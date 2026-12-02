# AI prompts

Tool: Claude Code (model: Claude Opus 5.5), run in my editor.

I wrote these prompts in Chinese, my first language. Below are faithful
English translations. Nothing is shortened except the task text, which I
pasted unchanged in English (see the task statement).

---

## Prompt 1: compare approaches

> [Pasted the full task statement: "Secret Finder … Build a CLI tool that
> finds them in a change … Time: about 30 minutes …"]
>
> This is an interview task for a job I'm applying to. Based on this task,
> first give me several technical approaches and explain their pros and cons
> clearly, and also what the popular libraries in today's ecosystem do. I plan
> to use Node.js.

**What the AI answered (summary):** It compared gitleaks, trufflehog,
detect-secrets, secretlint, git-secrets and GitHub secret scanning, then laid
out approaches: provider regexes only, Shannon entropy, keyword plus
assignment context, live verification, LLM classification, and wrapping
gitleaks. It recommended provider regexes, keyword rules, and entropy used
only as a filter, applied to added lines only. It also recommended:

- turning all three inputs into a unified diff
- calling git with `execFile`
- redacting output and using exit codes for CI
- zero dependencies
- no LLM in the main path, because it would send secrets to a third party

It listed the failure cases to write in the README, including untracked
files, merge commits, and history.

## Prompt 2: build it

> OK, following the plan you just described, build a first version for me,
> then save the prompts to prompt.md. Can you translate them before saving?
> I want to speak in Chinese, but what the interviewer sees will probably be
> the prompts, probably in English. Can you also create my GitHub repo
> directly from here?

**What the AI did:** It wrote the code, the 4 tests and the README. It ran the
tool on 30 commits of another project of mine to check for false positives
(results are in the README under "Where it fails"). It also wrote this file.

## Prompts 3 to 5: GitHub setup

> [Ran `gh auth login` through the assistant.]

> Make it public, and change the author to my real name: JialiNong. The
> original one was my English name.

**What the AI did:** It rewrote the single commit's author to my GitHub
noreply address and force-pushed before switching the repo to public, so the
old email was never public.

## Prompt 6: review against a checklist

> [Pasted a review of the plan that I had got in a separate AI chat. Its
> points: secrets must be read but never leaked (redact, do not store, no
> network); support all three inputs, and treat a pre-commit hook as a variant
> scanning `git diff --cached`; scan only added lines with correct line
> numbers; regex rules + keyword assignments + connection strings + optional
> entropy; handle false positives (placeholders, lock/minified/binary files,
> inline ignore comments); exit codes; CI as a second line of defense because
> `--no-verify` skips hooks; write from scratch but mention gitleaks /
> trufflehog; keep an AI log; README failure cases including key rotation.]
>
> This is what I discussed earlier with Claude in another client. Have you
> done all of the above?

**What the AI did:** It checked each point against the code. It added the
missing `--staged` mode and a test showing why a hook must scan the index,
not the working tree. It added the hook and CI setup, key rotation, and the
gitleaks note to the README. It chose not to skip lock files and explained
why in the README.

## Prompt 7: test coverage

> OK, so now, have you written tests for all the cases that should be
> covered, or at least most of them?

**What the AI did:** It said no. The `--diff` file/stdin input had no test,
and neither did several rules or edge cases. It added tests for all of them.
The new tests found two real bugs, which it fixed:

- quadratic regex time on long lines, 20 s for 160 KB
- octal-escaped non-ASCII file names were not decoded

## Prompt 8: review against the task statement

> [Pasted the full task statement again.]
>
> This is the original task. Based on it, review the current secret-finder
> code in reverse: from the angles of code structure, functionality, test
> coverage and security, tell me what is wrong, and list the severity of
> each problem.

**What the AI did:** It read every file, ran the tests, and checked each
suspected problem in a temporary repo instead of only reading the code. It
reported, by severity:

- High: unreadable input was reported as clean (colored `git diff`, a
  combined merge diff, a file that is not a diff all gave "No secrets found"
  and exit code 0); running from a subdirectory missed untracked files at the
  repo root; common formats were missed (unquoted YAML `password: x`, `.env`
  lines with a trailing `# comment`, lowercase `.env` keys).
- Medium: untracked files were read whole before the size check and symlinks
  were followed (reading outside the repo, possible hang on a FIFO); the
  placeholder filter dropped real passphrases like
  `correct-horse-battery-staple`, and the README wrongly said `password1` is
  filtered; no file-name rules, so binary key stores (`.p12`, `.jks`) were
  invisible; missing OpenAI, GitLab and npm token formats; two large CLI
  tests with shared state that hid later failures.
- Low: inconsistent test counts in the README, an ignore marker that silences
  a whole line, file names printed to the terminal without escaping,
  `core.fsmonitor` in an untrusted repo, a wall-clock timing test.

## Prompt 9: fix and log

> OK, fix all the high and medium risks you listed. Also save the prompts from
> this conversation into prompt.md, translated into English.

**What the AI did:**

- The parser now fails closed: color codes, combined diffs and non-diff input
  exit with code 2 and an error message.
- The working-tree mode runs from the repository root.
- Untracked files are checked with `lstat` first: symlinks, FIFOs and devices
  are skipped, and the size limit is checked before reading.
- New rules: unquoted values in config files (YAML, `.env*`, `.properties`,
  `.ini`, ...), trailing comments on `.env` lines, OpenAI, GitLab, npm, PyPI
  and SendGrid tokens, and file-name rules for SSH keys, key stores,
  credentials files and `.env` (templates like `.env.example` allowed).
- The field-name filter now needs a secret-like word, so passphrases are
  reported.
- Output is sorted by file and line.
- The CLI tests were split into one test per scenario, each with its own repo.
  Every fix has a regression test. The AI ran the new end-to-end tests against
  the old source and 5 of them failed, which confirmed they cover the bugs.
  23 tests in total.
- The README was updated to match, including the wrong `password1` claim and
  a wrong column number in the example output.
- The low-severity items were left as they were.

## Prompt 10: cut back to the task's scope

> I just opened a new chat to review the current state. The AI said I had
> done a bit too much: the task only asks for 2 to 3 tests and a very short
> README. So, given that, which 2 to 3 tests do you think must stay, and how
> short can the README be while still covering the main parts? Based on that,
> how would you simplify this repo? Also translate this prompt and record it
> in prompt.md.

**What the AI did:**

- Tests: 23 tests in 3 files became 3 tests in one file. One for the parser
  (added lines, line numbers), one for the rules (findings, redaction, no
  placeholders), and one end-to-end test that covers `--commit`, `--diff` on
  stdin, and the working tree. It also checks that bad input exits 2.
- README: from about 250 lines to about 50. It now covers how to run it, the
  exit codes, how it works, and where it fails.
- Code: it removed the file-name rules (`.p12`, `id_rsa`, `.env` by name), the
  listing of binary files, and `--json`. These went beyond the task. It kept
  the parts with a safety reason: fail closed on unreadable input, git called
  without a shell, `--end-of-options`, untracked files checked with `lstat`
  and a size limit, and redacted output.
