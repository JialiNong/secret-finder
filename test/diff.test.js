import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDiff } from '../src/diff.js';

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

  assert.deepEqual(parseDiff(diff), [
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

  assert.deepEqual(parseDiff(diff), [
    { file: 'café "x".txt', line: 1, text: 'one' },
    { file: 'notes.txt', line: 6, text: 'six' },
    { file: 'notes.txt', line: 7, text: 'seven' },
  ]);
});
