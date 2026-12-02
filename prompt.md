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
