# secret-finder

A small CLI that scans a change for hardcoded secrets (API keys, tokens,
private keys, passwords) and reports each finding with file, line, and a reason.

It needs Node.js 20 or later and git. It has no dependencies.

## Run it

```bash
git clone <this repo> && cd secret-finder
npm test                                    # 4 tests, node:test

# 1. Uncommitted changes (staged + unstaged + untracked files), default
node bin/secret-finder.js

# 2. Only staged changes (what `git commit` will record)
node bin/secret-finder.js --staged

# 3. One commit
node bin/secret-finder.js --commit HEAD
node bin/secret-finder.js --commit 3f78685

# 4. A diff from a file or stdin
node bin/secret-finder.js --diff change.patch
git diff main...feature | node bin/secret-finder.js --diff -

# Machine-readable output
node bin/secret-finder.js --commit HEAD --json
```

You can also run `npm link` once and then call `secret-finder` anywhere.

Example output (the value is always redacted):

```
config.js:2:9  aws-access-key-id  AWS access key ID  AKIA************NDOM
.env:2:1  env-assignment  Hardcoded value for a secret-like environment variable (STRIPE_SECRET_KEY)  Zq********x4
2 potential secret(s) found.
```

Exit codes: `0` nothing found, `1` findings, `2` usage or git error. Hooks and
CI rely on a non-zero exit code to block a commit or fail a build. To silence a
known false positive, put `secret-finder:ignore` anywhere on that line.

Stdin must be asked for explicitly (`--diff -`). If the tool read stdin
whenever it was not a terminal, a CI job with an empty stdin would scan
nothing and report "clean".

## Use it as a pre-commit hook and in CI

```bash
# .git/hooks/pre-commit  (then: chmod +x .git/hooks/pre-commit)
#!/bin/sh
exec node /path/to/secret-finder/bin/secret-finder.js --staged
```

The hook uses `--staged`, not the default mode. The index is what gets
committed, and it can differ from the files on disk. If a secret is staged and
then deleted from the file without re-staging, a working-tree scan misses it.

A hook alone is not enough. `git commit --no-verify` skips it, and a
contributor may never install it. Run the same tool in CI as a second line of
defense, for example on each commit of a pull request:

```bash
for c in $(git rev-list origin/main..HEAD); do
  node bin/secret-finder.js --commit "$c" || exit 1
done
```

## How it works

```
input ──► unified diff text ──► parseDiff (added lines only) ──► rules ──► report
```

1. **One input format.** All three inputs become a unified diff. Commits use
   `git show`, the working tree uses `git diff HEAD`, and untracked files are
   turned into "new file" diffs. The rest of the pipeline only ever sees diff
   text.
2. **Only added lines.** The parser tracks each hunk's remaining line counts,
   so it gets new-file line numbers right and does not mistake a content line
   starting with `++` for a `+++` file header.
3. **Rules, most specific first.** Rules are tried in order of confidence:
   - Provider formats: AWS, GitHub, Slack, Stripe, Google, Anthropic, JWT, and
     PEM private keys. These are near zero false positives.
   - Heuristics: a credential inside a URL, `password = "..."` style
     assignments, and `.env`-style `SECRET_KEY=...` lines. Their values must
     pass a placeholder filter (`${VAR}`, `process.env`, `<your-key>`,
     `changeme`, ...) and a minimum Shannon entropy.
   - If two rules match the same text on a line, only the more specific one is
     reported.
4. **Safe output.** Secrets are redacted, so the tool does not leak them again
   into CI logs.

Design choices worth noting:

- Git is called with `execFile` (no shell), and with `--end-of-options` plus
  `rev-parse --verify`. A "commit" like `--output=/tmp/x` is rejected instead
  of being run as a git option.
- Every regex quantifier that can run over unrelated text is bounded. While
  writing the tests I found that a 160 KB minified-style line (`a.a.a.…`)
  took 20 seconds, because the URL rule's scheme part was unbounded. The URL
  scheme and the JWT header are now capped, and a test guards against
  regressions.
- Git output is pinned (`--no-color --no-ext-diff --no-textconv`, fixed
  `a/` `b/` prefixes, `core.quotepath=off`) so user config cannot break parsing.
- Lock files and minified files are not skipped. There is no standalone
  entropy rule, so their hashes do not match anything. Skipping them would
  also hide real leaks such as a registry URL with an auth token in
  `package-lock.json`.
- No dependencies: `node:util` parseArgs, `node:child_process`, `node:test`.
- In production I would use gitleaks or trufflehog. The rule design here
  follows theirs (provider regexes first, entropy as a filter, allowlists).
  The task asked for a from-scratch tool.
- I did not use an LLM to classify findings. Sending suspected secrets to a
  third-party API would itself be a leak.

## Where it fails

**Misses (false negatives)**

- Secrets that match no rule and are not assigned to a secret-like name, e.g.
  `const p = "Tr0ub4dor&3"`, or a key passed directly as a function argument.
- Secrets split across lines, concatenated, base64-encoded, or otherwise
  obfuscated.
- Values with spaces or quotes inside them (the generic rules stop at those).
- Provider formats not in the rule list (Azure, GCP service-account JSON
  fields, Twilio, npm tokens, and many more).
- **History.** It scans one change. A secret added in an older commit and
  removed later is still in git history and is not reported. Removed lines are
  ignored on purpose.
- Untracked files over 1 MB and binary files are skipped. Ignored files
  (`.gitignore`) are skipped, which is usually what you want.
- Merge commits are scanned against their first parent only. Conflict
  resolutions that differ from both parents are not looked at separately.

**If a secret was already pushed:** rotate it right away. Removing it in a
new commit, or even rewriting history, is not enough, because clones, forks
and caches may already have it.

**Noise (false positives)**

- Local dev credentials, e.g. `postgres://app:app_local@127.0.0.1/db` in a
  `.env.example` or a test script. Running the tool over 30 commits of a real
  project gave 8 findings, all of this kind. I chose to keep reporting them,
  because the same line often gets copied with a real password.
- Test fixtures and documentation examples that look real.
- Running the tool on this repo first flagged `"secret-finder": "bin/secret-finder.js"`
  in `package.json`, because the key contains "secret". I added a filter for
  path-like values. Other harmless values next to secret-like names will still
  slip through.
- Random-looking non-secrets assigned to names like `token` or `secret`
  (e.g. a CSRF field name or a public ID).
- The placeholder list and the entropy threshold (2.5 bits/char) are
  heuristics. A weak real password like `password1` is filtered out, and some
  strings that are not secrets will pass.

**Not done (next steps)**

- Check whether a key is live by calling the provider (as trufflehog does).
- A config file for custom rules and allowlists, and a baseline file for
  findings already accepted.
- Scanning a whole commit range or full history (`git log -p`).
- A command that installs the pre-commit hook.
- A standalone high-entropy rule for unknown key formats, behind a flag
  because of its noise.

## Tests

`npm test` runs 8 tests in 3 files, using only `node:test`.

- `test/diff.test.js`, the parser:
  - line numbers across hunks, with deleted and new files, a `++` content
    line, and the "no newline" marker
  - CRLF line endings, quoted and octal-escaped non-ASCII paths, and plain
    GNU diff output
- `test/scan.test.js`, the rules:
  - provider and generic detections with redaction
  - a list of things that must not be flagged
  - one sample per provider rule
  - a speed check on 160 KB hostile lines
- `test/cli.test.js`, end to end in temporary git repos:
  - every input mode (`--commit`, `--staged`, the working tree, `--diff` from
    a file and from stdin)
  - correct file and line numbers, human and JSON output, exit codes 0/1/2
  - an untracked `.env`, a repo with no commits, a merge commit
  - skipped binary and ignored files
  - running outside a git repo, and rejection of option injection

Fake secrets in tests are built by string concatenation, so this repo never
contains a full token that GitHub push protection or other scanners would
block.

## AI usage

I used Claude Code (Claude Opus 5.5). My prompts are in [prompt.md](prompt.md).
