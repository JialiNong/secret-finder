import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../bin/secret-finder.js', import.meta.url));
const AWS_ID = 'AKIA' + 'Q3EXAMPLE7RANDOM';

const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), 'secret-finder-'));
  dirs.push(d);
  return d;
};

const gitIn = (cwd) => (...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8' });
const cliIn = (cwd) => (args, input) =>
  spawnSync(process.execPath, [CLI, ...args], { cwd, input, encoding: 'utf8' });

const repo = tempDir();
const git = gitIn(repo);
const cli = (...args) => cliIn(repo)(args);

test('end to end: commit, working tree (incl. untracked), staged, and bad input', () => {
  git('init', '-q');
  writeFileSync(join(repo, 'config.js'), 'module.exports = {};\n');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  writeFileSync(join(repo, 'config.js'), `module.exports = {\n  key: "${AWS_ID}",\n};\n`);
  git('commit', '-qam', 'add key');

  // --commit: the key added on line 2 of config.js
  const byCommit = cli('--commit', 'HEAD', '--json');
  assert.equal(byCommit.status, 1, byCommit.stderr);
  const [finding] = JSON.parse(byCommit.stdout);
  assert.equal(finding.file, 'config.js');
  assert.equal(finding.line, 2);
  assert.equal(finding.rule, 'aws-access-key-id');

  // The parent commit is clean.
  assert.equal(cli('--commit', 'HEAD~1').status, 0);

  // Working tree: an untracked .env is scanned too.
  writeFileSync(join(repo, '.env'), 'PORT=3000\nSTRIPE_SECRET_KEY=Zq81mWv0pLx4\n');
  const wt = cli('--json');
  assert.equal(wt.status, 1, wt.stderr);
  assert.deepEqual(
    JSON.parse(wt.stdout).map((f) => [f.file, f.line, f.rule]),
    [['.env', 2, 'env-assignment']],
  );

  // --staged scans what will be committed: a secret that is staged but then
  // removed from the file on disk is still caught.
  writeFileSync(join(repo, 'config.js'), `module.exports = {\n  key: "${AWS_ID}",\n  password: "Zq81mWv0pLx4",\n};\n`); // secret-finder:ignore
  git('add', 'config.js');
  writeFileSync(join(repo, 'config.js'), `module.exports = {\n  key: "${AWS_ID}",\n};\n`);
  const staged = cli('--staged', '--json');
  assert.equal(staged.status, 1, staged.stderr);
  assert.deepEqual(
    JSON.parse(staged.stdout).map((f) => [f.file, f.line, f.rule]),
    [['config.js', 3, 'generic-assignment']],
  );
  assert.equal(cli('--staged', '--commit', 'HEAD').status, 2);

  // A git option passed as a revision is rejected, not executed.
  const injected = cli('--commit=--output=pwned.txt');
  assert.equal(injected.status, 2);
  assert.match(injected.stderr, /not a commit/);
});

test('end to end: --diff from a file and stdin, text output, empty and non-git dirs, merges, skipped files', () => {
  const dir = tempDir();
  const g = gitIn(dir);
  const run = cliIn(dir);
  g('init', '-q', '-b', 'main');

  // A repo with no commits yet: the working tree is compared to the empty tree.
  writeFileSync(join(dir, 'app.js'), `const a = 1;\nconst k = "${AWS_ID}";\n`);
  g('add', 'app.js');
  const empty = run(['--json']);
  assert.equal(empty.status, 1, empty.stderr);
  assert.deepEqual(JSON.parse(empty.stdout).map((f) => [f.file, f.line]), [['app.js', 2]]);
  g('commit', '-q', '-m', 'init');

  // --diff with a file and with stdin, and the human-readable format.
  const patch = g('show', '--format=', 'HEAD');
  writeFileSync(join(dir, 'change.patch'), patch);
  for (const [args, input] of [[['--diff', 'change.patch']], [['--diff', '-'], patch]]) {
    const r = run(args, input);
    assert.equal(r.status, 1, r.stderr);
    assert.equal(r.stdout, 'app.js:2:12  aws-access-key-id  AWS access key ID  AKIA************NDOM\n');
    assert.equal(r.stderr, '1 potential secret(s) found.\n');
  }
  const clean = run(['--diff', '-'], '');
  assert.equal(clean.status, 0);
  assert.equal(clean.stderr, 'No secrets found.\n');
  rmSync(join(dir, 'change.patch'));
  assert.equal(run(['--diff', 'missing.patch']).status, 2);
  assert.equal(run(['--nope']).status, 2);

  // Merge commit: the branch's secret is reported against the first parent.
  g('checkout', '-q', '-b', 'feature');
  writeFileSync(join(dir, 'feature.js'), 'x();\ntoken: "Zq81mWv0pLx4Rt"\n'); // secret-finder:ignore
  g('add', '.');
  g('commit', '-q', '-m', 'feature');
  g('checkout', '-q', 'main');
  writeFileSync(join(dir, 'other.js'), 'y();\n');
  g('add', '.');
  g('commit', '-q', '-m', 'other');
  g('merge', '-q', '--no-ff', '-m', 'merge', 'feature');
  const merge = run(['--commit', 'HEAD', '--json']);
  assert.equal(merge.status, 1, merge.stderr);
  assert.deepEqual(JSON.parse(merge.stdout).map((f) => [f.file, f.line]), [['feature.js', 2]]);

  // Untracked binary files and ignored files are skipped.
  writeFileSync(join(dir, '.gitignore'), 'local.env\n');
  writeFileSync(join(dir, 'local.env'), 'API_KEY=Zq81mWv0pLx4Rt\n');
  writeFileSync(join(dir, 'blob.bin'), Buffer.from([0, 1, 2, ...Buffer.from(`k=${AWS_ID}`)]));
  const wt = run([]);
  assert.equal(wt.status, 0, wt.stdout + wt.stderr);

  // Outside a git repo the git-based modes fail clearly with exit code 2.
  const plain = tempDir();
  const outside = cliIn(plain)([]);
  assert.equal(outside.status, 2);
  assert.match(outside.stderr, /not a git repository/i);
});
