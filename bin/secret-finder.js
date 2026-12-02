#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { DiffFormatError, parseDiff } from '../src/diff.js';
import { commitDiff, readDiffFile, stagedDiff, workingTreeDiff } from '../src/input.js';
import { scanLines, scanPaths } from '../src/scan.js';

const USAGE = `Usage: secret-finder [options]

Scans the lines a change ADDS and reports likely secrets.

Input (pick one; default is the working tree):
  --diff <file>     read a unified diff from a file ("-" for stdin)
  --commit <rev>    scan one commit (hash, branch, HEAD~1, ...)
  --staged          scan only staged changes (use this in a pre-commit hook)
  (none)            scan uncommitted changes, staged + unstaged + untracked

Options:
  --json            print findings as JSON
  -h, --help        show this help

Exit codes: 0 no findings, 1 findings, 2 usage or runtime error, or input
that is not a plain unified diff (colored or combined merge output).
Silence a known false positive by adding "secret-finder:ignore" to the line.`;

async function main(argv) {
  let args;
  try {
    args = parseArgs({
      args: argv,
      options: {
        diff: { type: 'string' },
        commit: { type: 'string' },
        staged: { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    }).values;
  } catch (err) {
    console.error(`${err.message}\n\n${USAGE}`);
    return 2;
  }
  if (args.help) {
    console.log(USAGE);
    return 0;
  }
  const modes = [args.diff !== undefined, args.commit !== undefined, args.staged].filter(Boolean);
  if (modes.length > 1) {
    console.error('Use only one of --diff, --commit, --staged.');
    return 2;
  }

  const cwd = process.cwd();
  let diffText;
  try {
    if (args.diff !== undefined) diffText = await readDiffFile(args.diff);
    else if (args.commit !== undefined) diffText = await commitDiff(args.commit, cwd);
    else if (args.staged) diffText = await stagedDiff(cwd);
    else diffText = await workingTreeDiff(cwd);
  } catch (err) {
    const msg = err.stderr?.trim() || err.message;
    console.error(`secret-finder: ${msg}`);
    return 2;
  }

  let diff;
  try {
    diff = parseDiff(diffText);
  } catch (err) {
    if (!(err instanceof DiffFormatError)) throw err;
    // Fail closed: unreadable input must not be reported as clean.
    console.error(`secret-finder: ${err.message}`);
    return 2;
  }
  // Group by file; a file-name finding (no line) comes before its line findings.
  const findings = [...scanPaths(diff.files), ...scanLines(diff.added)].sort(
    (a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : (a.line ?? 0) - (b.line ?? 0)),
  );

  if (args.json) {
    console.log(JSON.stringify(findings, null, 2));
  } else {
    for (const f of findings) {
      console.log(
        f.line === null
          ? `${f.file}  ${f.rule}  ${f.reason}`
          : `${f.file}:${f.line}:${f.column}  ${f.rule}  ${f.reason}  ${f.match}`,
      );
    }
    console.error(
      findings.length === 0 ? 'No secrets found.' : `${findings.length} potential secret(s) found.`,
    );
  }
  return findings.length > 0 ? 1 : 0;
}

process.exitCode = await main(process.argv.slice(2));
