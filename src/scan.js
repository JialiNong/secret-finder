import { PATH_RULES, RULES } from './rules.js';

export const IGNORE_MARKER = 'secret-finder:ignore';

const PLACEHOLDER_WORDS = new Set([
  'password', 'passwd', 'secret', 'token', 'changeme', 'example', 'sample',
  'dummy', 'test', 'testing', 'redacted', 'null', 'none', 'undefined',
  'true', 'false', 'required', 'optional', 'string',
]);

/** Values that are clearly not a real secret: references, templates, filler. */
export function isPlaceholder(value) {
  const v = value.toLowerCase();
  if (PLACEHOLDER_WORDS.has(v)) return true;
  if (/^[$%<{[]/.test(value)) return true; // ${VAR}, %VAR%, <token>, {{x}}
  if (/^[!&*|>]/.test(value)) return true; // YAML tags, anchors, aliases, block scalars
  if (/process\.env|os\.environ|getenv|env\(/i.test(value)) return true;
  if (/example|placeholder|your[_-]|changeme|xxxx|\*\*\*/.test(v)) return true;
  if (/^(.)\1+$/.test(value)) return true; // aaaaaa, 000000
  // A field name such as access_token or api-key. It must itself name a
  // secret, so a passphrase like correct-horse-battery-staple is still reported.
  if (/^[a-z]+(?:[_-][a-z]+)+$/.test(value) && /pass|pwd|secret|token|key|cred|auth/.test(value)) return true;
  if (/^(?:\.{0,2}\/)?[\w.-]+(?:\/[\w.-]+)+\.[a-z]{1,5}$/i.test(value)) return true; // bin/tool.js (a path)
  return false;
}

/** Shannon entropy in bits per character. */
export function entropy(s) {
  const counts = new Map();
  for (const ch of s) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let h = 0;
  for (const n of counts.values()) {
    const p = n / s.length;
    h -= p * Math.log2(p);
  }
  return h;
}

const MIN_GENERIC_ENTROPY = 2.5;

export function redact(secret) {
  if (secret.length <= 8) return secret.slice(0, 2) + '*'.repeat(secret.length - 2);
  const keep = secret.length >= 16 ? 4 : 2;
  return secret.slice(0, keep) + '*'.repeat(secret.length - keep * 2) + secret.slice(-keep);
}

/**
 * @param {{ file: string, line: number, text: string }[]} addedLines
 * @param {typeof RULES} rules
 */
export function scanLines(addedLines, rules = RULES) {
  const findings = [];
  for (const { file, line, text } of addedLines) {
    if (text.includes(IGNORE_MARKER)) continue;
    const taken = []; // [start, end) ranges already claimed on this line
    for (const rule of rules) {
      if (rule.files && !rule.files.test(file)) continue;
      for (const m of text.matchAll(rule.regex)) {
        const secret = m.groups.secret;
        const start = m.index + m[0].indexOf(secret);
        const end = start + secret.length;
        if (taken.some(([s, e]) => start < e && s < end)) continue;
        if (rule.generic && (isPlaceholder(secret) || entropy(secret) < MIN_GENERIC_ENTROPY)) continue;
        taken.push([start, end]);
        findings.push({
          file,
          line,
          column: start + 1,
          rule: rule.id,
          reason: m.groups.key ? `${rule.reason} (${m.groups.key})` : rule.reason,
          match: rule.redact === false ? secret : redact(secret),
        });
      }
    }
  }
  return findings;
}

/**
 * Report files that are secrets by name (keystores, SSH keys, .env), whatever
 * their content. These findings have no line or column.
 * @param {string[]} files
 */
export function scanPaths(files, rules = PATH_RULES) {
  const findings = [];
  for (const file of files) {
    const rule = rules.find((r) => r.regex.test(file));
    if (rule) findings.push({ file, line: null, column: null, rule: rule.id, reason: rule.reason, match: null });
  }
  return findings;
}
