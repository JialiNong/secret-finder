import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const CLI = fileURLToPath(new URL('../bin/secret-finder.js', import.meta.url));
const AWS_ID = 'AKIA' + 'Q3EXAMPLE7RANDOM';

const repo = mkdtempSync(join(tmpdir(), 'secret-finder-'));
after(() => rmSync(repo, { recursive: true, force: true }));

const git = (...args) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: repo });
const cli = (...args) => spawnSync(process.execPath, [CLI, ...args], { cwd: repo, encoding: 'utf8' });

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
