# secret-finder

A CLI that scans the lines a change **adds** for hardcoded secrets and prints
file, line, and a reason for each. Node.js 20+ and git, no dependencies.

## Run

```bash
node bin/secret-finder.js                          # uncommitted changes, incl. untracked files
node bin/secret-finder.js --staged                 # staged only (for a pre-commit hook)
node bin/secret-finder.js --commit HEAD            # one commit
node bin/secret-finder.js --diff change.patch      # a diff file
git diff main | node bin/secret-finder.js --diff - # a diff on stdin
npm test                                           # 3 tests
```

```
config.js:2:9  aws-access-key-id  AWS access key ID  AKIA************NDOM
.env:2:19  env-assignment  Hardcoded value for a secret-like environment variable (STRIPE_SECRET_KEY)  Zq********x4
```

Exit code `0` = clean, `1` = findings, `2` = error or input it cannot read
(for example a colored diff). Values are redacted. Add `secret-finder:ignore`
to a line to silence it.

**How:** every input becomes a unified diff. The parser keeps only added
lines with their new line numbers. Rules run in order: provider formats
first (AWS, GitHub, Stripe, Slack, Google, private keys, JWT...), then
heuristics (`password = "..."`, `SECRET_KEY=...`, credentials in URLs). The
heuristics drop placeholders (`${VAR}`, `process.env`, `<your-key>`) and
low-entropy values.

## Where it fails

- **Misses:** secrets not assigned to a secret-like name (`f("Tr0ub4dor&3")`),
  secrets split, concatenated or base64-encoded, provider formats not in the
  list, binary files (`.p12`, `.jks`) and untracked files over 1 MB.
- **Only this change:** a secret added and later removed is still in git
  history. If it was pushed, rotate it.
- **Noise:** local dev credentials (`postgres://app:app@localhost`), realistic
  test fixtures, random-looking values under names like `token`.
- Merge commits are compared with their first parent only.

In production I would use gitleaks or trufflehog. This tool follows the same
design. Findings are not sent to an LLM, because that would leak the secret again.

## AI usage

Built with Claude Code. Prompts are in [prompt.md](prompt.md).
