import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scanLines } from '../src/scan.js';

// Fake secrets are assembled at runtime so this file never contains a
// complete token that other scanners (or GitHub push protection) would flag.
const AWS_ID = 'AKIA' + 'Q3EXAMPLE7RANDOM';
const GH_TOKEN = 'ghp_' + 'aB3dE5gH7jK9mN1pQ3sT5vX7zA9cE1gI3kM5';
const PEM = '-----BEGIN RSA ' + 'PRIVATE KEY-----';

// Deterministic filler for building fake keys of an exact length.
const fill = (n) => 'aB3dE5gH7jK9mN1pQ3sT5vX7zA9cE1gI3kM5oP7rS9uW1yZ3'.repeat(4).slice(0, n);

const lines = (...texts) => texts.map((text, i) => ({ file: 'f.js', line: i + 1, text }));

test('detects provider keys and generic secrets, and redacts the value', () => {
  const findings = scanLines(
    lines(
      `const id = "${AWS_ID}";`,
      `token: '${GH_TOKEN}'`,
      PEM,
      'DB_PASSWORD=hunter2',
      'const url = "postgres://admin:s3cr3tPw@db.internal:5432/app";', // secret-finder:ignore
    ),
  );

  assert.deepEqual(
    findings.map((f) => [f.line, f.rule]),
    [
      [1, 'aws-access-key-id'],
      [2, 'github-token'], // provider rule wins over generic-assignment
      [3, 'private-key'],
      [4, 'env-assignment'],
      [5, 'url-credentials'],
    ],
  );
  // Output must never contain the full secret.
  for (const f of findings.filter((f) => f.rule !== 'private-key')) {
    assert.ok(f.match.includes('*'), `${f.rule} not redacted: ${f.match}`);
  }
  assert.equal(findings[0].match, 'AKIA************NDOM');
});

test('does not flag references, placeholders, hashes, or ignored lines', () => {
  const findings = scanLines(
    lines(
      'const password = process.env.DB_PASSWORD;',
      'password: "${DB_PASSWORD}"',
      'API_KEY=<your-api-key>',
      'token = "changeme"',
      'const tokenField = "access_token";',
      'secretsFile: "config/secrets.yml"',
      'commit 3f786850e387550fdab836ed7e6dc881de23001b',
      'const id = "550e8400-e29b-41d4-a716-446655440000";',
      'password = "aaaaaaaa"',
      `const fixture = "${AWS_ID}"; // secret-finder:ignore`,
    ),
  );
  assert.deepEqual(findings, []);
});

test('each provider rule fires on a sample of its format', () => {
  const samples = {
    'aws-secret-access-key': `aws_secret_access_key = "${fill(40)}"`,
    'github-token': `GH=${'github_pat_' + fill(82)}`,
    'slack-token': `slack: "${'xoxb-' + '1234567890-' + fill(24)}"`,
    'slack-webhook': `url = ${'https://hooks.slack.com/services/' + 'T0123ABCD/B0123ABCD/' + fill(24)}`,
    'stripe-secret-key': `stripe(${JSON.stringify('sk_live_' + fill(24))})`,
    'google-api-key': `key=${'AIza' + fill(35)}&q=1`,
    'anthropic-api-key': `new Anthropic({ apiKey: "${'sk-ant-' + 'api03-' + fill(40)}" })`,
    jwt: `Authorization: Bearer ${'eyJ' + fill(20)}.${'eyJ' + fill(30)}.${fill(43)}`,
  };
  for (const [rule, text] of Object.entries(samples)) {
    const found = scanLines(lines(text));
    assert.deepEqual(found.map((f) => f.rule), [rule], `${rule}: ${text}`);
  }
});

test('long hostile lines finish quickly (no catastrophic backtracking)', () => {
  const hostile = ['a-'.repeat(80000), 'a.'.repeat(80000), 'eyJ-'.repeat(40000), 'password="'.repeat(16000)];
  const start = Date.now();
  for (const text of hostile) scanLines(lines(text));
  // Each line is ~160 KB. Before the quantifiers were bounded, one took 20 s.
  assert.ok(Date.now() - start < 2000, `took ${Date.now() - start} ms`);
});
