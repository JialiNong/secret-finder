import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseDiff } from '../src/diff.js';
import { scanLines } from '../src/scan.js';

// Fake secrets are built at runtime so this repo never contains a full token
// that GitHub push protection or other scanners would block.
const AWS_ID = 'AKIA' + 'Q3EXAMPLE7RANDOM';
const GH_TOKEN = 'ghp_' + 'aB3dE5gH7jK9mN1pQ3sT5vX7zA9cE1gI3kM5';
const CLI = fileURLToPath(new URL('../bin/secret-finder.js', import.meta.url));

test('parser: only added lines, with new-file line numbers', () => {
  const diff = [
    'diff --git a/app.js b/app.js',
    '--- a/app.js',
    '+++ b/app.js',
    '@@ -1,3 +1,3 @@',
    ' const a = 1;',
    '-const b = 2;',
    '+const b = 3;',
    ' const c = 4;',
    '@@ -10,2 +10,3 @@',
    ' x();',
    '+++counter;', // content "++counter;", not a file header
    ' y();',
    'diff --git a/old.txt b/old.txt',
    '--- a/old.txt',
    '+++ /dev/null',
    '@@ -1 +0,0 @@',
    '-removed lines are ignored',
    '',
  ].join('\n');

  assert.deepEqual(parseDiff(diff), [
    { file: 'app.js', line: 2, text: 'const b = 3;' },
    { file: 'app.js', line: 11, text: '++counter;' },
  ]);
});

test('rules: real secrets are found and redacted; references and placeholders are not', () => {
  const lines = (...texts) => texts.map((text, i) => ({ file: 'f.js', line: i + 1, text }));

  const found = scanLines(
    lines(
      `const id = "${AWS_ID}";`,
      `token: '${GH_TOKEN}'`, // provider rule wins over the generic one
      'DB_PASSWORD=hunter2',
      'const url = "postgres://admin:s3cr3tPw@db.internal/app";', // secret-finder:ignore
    ),
  );
  assert.deepEqual(
    found.map((f) => [f.line, f.rule]),
    [
      [1, 'aws-access-key-id'],
      [2, 'github-token'],
      [3, 'env-assignment'],
      [4, 'url-credentials'],
    ],
  );
  assert.equal(found[0].match, 'AKIA************NDOM');

  const clean = [
    'const password = process.env.DB_PASSWORD;',
    'password: "${DB_PASSWORD}"',
    'API_KEY=<your-api-key>',
    'const tokenField = "access_token";',
    `const fixture = "${AWS_ID}"; // secret-finder:ignore`,
  ];
  for (const text of clean) assert.deepEqual(scanLines(lines(text)), [], text);
});

test('CLI: --commit, working tree and --diff all report file:line; bad input exits 2', () => {
  const dir = mkdtempSync(join(tmpdir(), 'secret-finder-'));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
      cwd: dir,
      encoding: 'utf8',
    });
  const run = (args, input) => spawnSync(process.execPath, [CLI, ...args], { cwd: dir, input, encoding: 'utf8' });

  git('init', '-q');
  writeFileSync(join(dir, 'app.js'), `const a = 1;\nconst k = "${AWS_ID}";\n`);
  git('add', '.');
  git('commit', '-q', '-m', 'add key');
  const expected = 'app.js:2:12  aws-access-key-id  AWS access key ID  AKIA************NDOM\n';

  // 1. A commit
  const commit = run(['--commit', 'HEAD']);
  assert.equal(commit.status, 1, commit.stderr);
  assert.equal(commit.stdout, expected);

  // 2. A diff on stdin
  const stdin = run(['--diff', '-'], git('show', '--format=', 'HEAD'));
  assert.equal(stdin.status, 1, stdin.stderr);
  assert.equal(stdin.stdout, expected);

  // 3. The working tree: clean, then an untracked .env
  assert.equal(run([]).status, 0);
  writeFileSync(join(dir, '.env'), 'PORT=3000\nSTRIPE_SECRET_KEY=Zq81mWv0pLx4\n');
  const tree = run([]);
  assert.equal(tree.status, 1, tree.stderr);
  assert.match(tree.stdout, /^\.env:2:19 {2}env-assignment /);

  // Fail closed: colored output and option injection are errors, not "clean".
  assert.equal(run(['--diff', '-'], git('show', '--color=always', 'HEAD')).status, 2);
  assert.equal(run(['--commit=--output=pwned.txt']).status, 2);
});
