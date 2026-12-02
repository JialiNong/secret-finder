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
