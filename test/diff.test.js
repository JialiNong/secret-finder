import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DiffFormatError, parseDiff } from '../src/diff.js';

test('parseDiff returns only added lines with new-file line numbers', () => {
  const diff = [
    'diff --git a/app.js b/app.js',
    'index 111..222 100644',
    '--- a/app.js',
    '+++ b/app.js',
    '@@ -1,3 +1,3 @@',
    ' const a = 1;',
    '-const b = 2;',
    '+const b = 3;',
    ' const c = 4;',
    '@@ -10,2 +10,3 @@',
    ' x();',
    '+++counter;', // content "++counter;" must not be read as a file header
    ' y();',
    '\\ No newline at end of file',
    'diff --git a/old.txt b/old.txt',
    'deleted file mode 100644',
    '--- a/old.txt',
    '+++ /dev/null',
    '@@ -1 +0,0 @@',
    '-gone',
    'diff --git a/new file.txt b/new file.txt',
    'new file mode 100644',
    '--- /dev/null',
    '+++ b/new file.txt',
    '@@ -0,0 +1,2 @@',
    '+first',
    '+second',
    '',
  ].join('\n');

  const { files, added } = parseDiff(diff);
  assert.deepEqual(files, ['app.js', 'new file.txt']);
  assert.deepEqual(added, [
    { file: 'app.js', line: 2, text: 'const b = 3;' },
    { file: 'app.js', line: 11, text: '++counter;' },
    { file: 'new file.txt', line: 1, text: 'first' },
    { file: 'new file.txt', line: 2, text: 'second' },
  ]);
});

test('parseDiff handles CRLF, quoted and non-ASCII paths, and diffs without a/ b/ prefixes', () => {
  const diff = [
    'diff --git "a/caf\\303\\251 \\"x\\".txt" "b/caf\\303\\251 \\"x\\".txt"',
    '--- /dev/null',
    '+++ "b/caf\\303\\251 \\"x\\".txt"',
    '@@ -0,0 +1 @@',
    '+one',
    '--- notes.txt\t2024-01-01 00:00:00',
    '+++ notes.txt\t2024-01-02 00:00:00', // GNU diff style: no prefix, timestamp
    '@@ -5,0 +6,2 @@',
    '+six',
    '+seven',
  ].join('\r\n');

  assert.deepEqual(parseDiff(diff).added, [
    { file: 'café "x".txt', line: 1, text: 'one' },
    { file: 'notes.txt', line: 6, text: 'six' },
    { file: 'notes.txt', line: 7, text: 'seven' },
  ]);
});

test('parseDiff lists binary files, which have no hunks', () => {
  const diff = [
    'diff --git a/certs/key.p12 b/certs/key.p12',
    'new file mode 100644',
    'index 0000000..bdc955b',
    'Binary files /dev/null and b/certs/key.p12 differ',
    'diff --git "a/q\\"x.jks" "b/q\\"x.jks"',
    'Binary files /dev/null and "b/q\\"x.jks" differ',
    'diff --git a/gone.pfx b/gone.pfx',
    'deleted file mode 100644',
    'Binary files a/gone.pfx and /dev/null differ',
    '',
  ].join('\n');
  assert.deepEqual(parseDiff(diff), { files: ['certs/key.p12', 'q"x.jks'], added: [] });
});

test('parseDiff fails closed on input it cannot read', () => {
  const key = 'AKIA' + 'Q3EXAMPLE7RANDOM';
  const cases = {
    colored: `\x1b[1mdiff --git a/a b/a\x1b[m\n\x1b[1m+++ b/a\x1b[m\n\x1b[36m@@ -0,0 +1 @@\x1b[m\n\x1b[32m+k = "${key}"\x1b[m\n`,
    combined: `diff --cc a\n--- a/a\n+++ b/a\n@@@ -1,1 -1,1 +1,2 @@@\n  x\n++k = "${key}"\n`,
    'not a diff': `const k = "${key}";\n`,
  };
  for (const [name, text] of Object.entries(cases)) {
    assert.throws(() => parseDiff(text), DiffFormatError, name);
  }
  // Empty input and a diff with no hunks (a pure rename) are fine.
  assert.deepEqual(parseDiff(''), { files: [], added: [] });
  assert.deepEqual(parseDiff('diff --git a/x b/y\nsimilarity index 100%\nrename from x\nrename to y\n').added, []);
  // Color codes inside a file's content are not color output.
  const content = '--- a/t.txt\n+++ b/t.txt\n@@ -0,0 +1 @@\n+\x1b[31mred\n';
  assert.equal(parseDiff(content).added[0].text, '\x1b[31mred');
});
