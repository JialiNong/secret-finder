import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

// End-to-end tests. Each test builds its own temporary repo, so one failure
// does not cascade and the failing scenario is named by its test.

const CLI = fileURLToPath(new URL('../bin/secret-finder.js', import.meta.url));
const AWS_ID = 'AKIA' + 'Q3EXAMPLE7RANDOM';

const dirs = [];
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), 'secret-finder-'));
  dirs.push(d);
  return d;
};

/** A fresh repo with one clean commit. */
function makeRepo() {
  const dir = tempDir();
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
      cwd: dir,
      encoding: 'utf8',
    });
  const write = (path, content) => {
    mkdirSync(join(dir, path, '..'), { recursive: true });
    writeFileSync(join(dir, path), content);
  };
  const run = (args = [], { cwd = dir, input } = {}) =>
    spawnSync(process.execPath, [CLI, ...args], { cwd, input, encoding: 'utf8' });
  const json = (args = [], opts) => {
    const r = run([...args, '--json'], opts);
    return { status: r.status, stderr: r.stderr, findings: r.stdout ? JSON.parse(r.stdout) : [] };
  };
  git('init', '-q', '-b', 'main');
  write('config.js', 'module.exports = {};\n');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  return { dir, git, write, run, json };
}

const summary = (findings) => findings.map((f) => [f.file, f.line, f.rule]);

test('--commit reports file, line and rule; a clean commit exits 0', () => {
  const r = makeRepo();
  r.write('config.js', `module.exports = {\n  key: "${AWS_ID}",\n};\n`);
  r.git('commit', '-qam', 'add key');

  const out = r.json(['--commit', 'HEAD']);
  assert.equal(out.status, 1, out.stderr);
  assert.deepEqual(summary(out.findings), [['config.js', 2, 'aws-access-key-id']]);
  assert.equal(r.run(['--commit', 'HEAD~1']).status, 0);
});

test('--commit rejects a git option passed as a revision', () => {
  const r = makeRepo();
  const out = r.run(['--commit=--output=pwned.txt']);
  assert.equal(out.status, 2);
  assert.match(out.stderr, /not a commit/);
});

test('--commit on a merge reports what the branch brought in', () => {
  const r = makeRepo();
  r.git('checkout', '-q', '-b', 'feature');
  r.write('feature.js', 'x();\ntoken: "Zq81mWv0pLx4Rt"\n'); // secret-finder:ignore
  r.git('add', '.');
  r.git('commit', '-q', '-m', 'feature');
  r.git('checkout', '-q', 'main');
  r.write('other.js', 'y();\n');
  r.git('add', '.');
  r.git('commit', '-q', '-m', 'other');
  r.git('merge', '-q', '--no-ff', '-m', 'merge', 'feature');

  const out = r.json(['--commit', 'HEAD']);
  assert.equal(out.status, 1, out.stderr);
  assert.deepEqual(summary(out.findings), [['feature.js', 2, 'generic-assignment']]);
});

test('working tree: tracked edits plus untracked files; .env is flagged by name and content', () => {
  const r = makeRepo();
  r.write('.env', 'PORT=3000\nSTRIPE_SECRET_KEY=Zq81mWv0pLx4\n');
  const out = r.json();
  assert.equal(out.status, 1, out.stderr);
  assert.deepEqual(summary(out.findings), [
    ['.env', null, 'dotenv-file'],
    ['.env', 2, 'env-assignment'],
  ]);
});

test('working tree from a subdirectory still sees untracked files at the root', () => {
  const r = makeRepo();
  r.write('src/app.js', 'x();\n');
  r.git('add', '.');
  r.git('commit', '-q', '-m', 'src');
  r.write('settings.yml', 'db:\n  password: Zq81mWv0pLx4\n');

  const out = r.json([], { cwd: join(r.dir, 'src') });
  assert.equal(out.status, 1, out.stderr);
  assert.deepEqual(summary(out.findings), [['settings.yml', 2, 'config-assignment']]);
});

test('working tree in a repo with no commits compares against the empty tree', () => {
  const dir = tempDir();
  execFileSync('git', ['init', '-q'], { cwd: dir });
  writeFileSync(join(dir, 'app.js'), `const a = 1;\nconst k = "${AWS_ID}";\n`);
  execFileSync('git', ['add', 'app.js'], { cwd: dir });
  const r = spawnSync(process.execPath, [CLI, '--json'], { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 1, r.stderr);
  assert.deepEqual(summary(JSON.parse(r.stdout)), [['app.js', 2, 'aws-access-key-id']]);
});

test('untracked files: symlinks are not followed, large and binary files are listed by name only', () => {
  const r = makeRepo();
  const outside = join(tempDir(), 'outside.txt');
  writeFileSync(outside, 'SECRET_TOKEN=Zq81mWv0pLx4Rt\n');
  symlinkSync(outside, join(r.dir, 'link.txt'));
  // Over the 1 MB limit: content is not read, so the key inside is not seen.
  r.write('big.txt', `k = "${AWS_ID}"\n` + 'x'.repeat(1024 * 1024));
  r.write('blob.bin', Buffer.from([0, 1, 2, ...Buffer.from(`k=${AWS_ID}`)]));
  r.write('release.p12', Buffer.from([0x30, 0x82, 0, 1, 2]));
  r.write('.gitignore', 'local.env\n');
  r.write('local.env', 'API_KEY=Zq81mWv0pLx4Rt\n'); // ignored by git

  const out = r.json();
  assert.equal(out.status, 1, out.stderr);
  assert.deepEqual(summary(out.findings), [['release.p12', null, 'keystore-file']]);
});

test('--staged scans the index, not the file on disk', () => {
  const r = makeRepo();
  r.write('config.js', 'module.exports = {\n  password: "Zq81mWv0pLx4",\n};\n'); // secret-finder:ignore
  r.git('add', 'config.js');
  r.write('config.js', 'module.exports = {};\n');

  const out = r.json(['--staged']);
  assert.equal(out.status, 1, out.stderr);
  assert.deepEqual(summary(out.findings), [['config.js', 2, 'generic-assignment']]);
  assert.equal(r.run(['--staged', '--commit', 'HEAD']).status, 2);
});

test('--staged reports a binary key store by name', () => {
  const r = makeRepo();
  r.write('certs/server.pfx', Buffer.from([0x30, 0x82, 0, 0, 1]));
  r.git('add', '.');
  const out = r.run(['--staged']);
  assert.equal(out.status, 1, out.stderr);
  assert.equal(out.stdout, 'certs/server.pfx  keystore-file  Key store or certificate bundle with a private key\n');
});

test('--diff from a file and from stdin, with text output', () => {
  const r = makeRepo();
  r.write('app.js', `const a = 1;\nconst k = "${AWS_ID}";\n`);
  r.git('add', '.');
  r.git('commit', '-q', '-m', 'app');
  const patch = r.git('show', '--format=', 'HEAD');
  r.write('change.patch', patch);

  for (const [args, input] of [[['--diff', 'change.patch']], [['--diff', '-'], patch]]) {
    const out = r.run(args, { input });
    assert.equal(out.status, 1, out.stderr);
    assert.equal(out.stdout, 'app.js:2:12  aws-access-key-id  AWS access key ID  AKIA************NDOM\n');
    assert.equal(out.stderr, '1 potential secret(s) found.\n');
  }
  const clean = r.run(['--diff', '-'], { input: '' });
  assert.equal(clean.status, 0);
  assert.equal(clean.stderr, 'No secrets found.\n');
});

test('--diff fails closed on colored output and on text that is not a diff', () => {
  const r = makeRepo();
  r.write('app.js', `const k = "${AWS_ID}";\n`);
  r.git('add', '.');
  r.git('commit', '-q', '-m', 'app');

  const colored = r.run(['--diff', '-'], { input: r.git('show', '--color=always', 'HEAD') });
  assert.equal(colored.status, 2);
  assert.match(colored.stderr, /color codes/);

  const notDiff = r.run(['--diff', 'app.js']);
  assert.equal(notDiff.status, 2);
  assert.match(notDiff.stderr, /not a unified diff/);
});

test('usage and environment errors exit 2', () => {
  const r = makeRepo();
  assert.equal(r.run(['--diff', 'missing.patch']).status, 2);
  assert.equal(r.run(['--nope']).status, 2);

  const outside = spawnSync(process.execPath, [CLI], { cwd: tempDir(), encoding: 'utf8' });
  assert.equal(outside.status, 2);
  assert.match(outside.stderr, /not a git repository/i);
});
