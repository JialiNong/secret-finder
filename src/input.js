import { execFile } from 'node:child_process';
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { quotePath } from './diff.js';

const run = promisify(execFile);
const MAX_BUFFER = 256 * 1024 * 1024;
const MAX_UNTRACKED_BYTES = 1024 * 1024;

// Flags that make git's output stable regardless of the user's config:
// no colors, no external diff tools, fixed a/ b/ prefixes, no context lines.
const DIFF_FLAGS = ['--no-color', '--no-ext-diff', '--no-textconv', '--src-prefix=a/', '--dst-prefix=b/', '-U0'];

async function git(args, cwd) {
  // execFile, never a shell string: user input never reaches a shell.
  const { stdout } = await run('git', ['-c', 'core.quotepath=off', ...args], {
    cwd,
    maxBuffer: MAX_BUFFER,
  });
  return stdout;
}

export async function readDiffFile(path) {
  if (path === '-') return readStdin();
  return readFile(path, 'utf8');
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

export async function commitDiff(rev, cwd) {
  // `--end-of-options` stops a value like "--output=/tmp/x" from being read as
  // a git option (execFile alone does not prevent option injection).
  let sha;
  try {
    sha = (await git(['rev-parse', '--verify', '--quiet', '--end-of-options', `${rev}^{commit}`], cwd)).trim();
  } catch {
    throw new Error(`not a commit: ${rev}`);
  }
  // For merge commits, show what the merge brought in relative to the first
  // parent instead of git's default combined diff (which we do not parse).
  return git(['show', '--format=', '--diff-merges=first-parent', ...DIFF_FLAGS, sha], cwd);
}

// What `git commit` would record: the index against HEAD. This is the right
// input for a pre-commit hook. The working tree can differ from the index, so
// scanning it could miss a staged secret that was later edited out of the file.
export async function stagedDiff(cwd) {
  return git(['diff', '--cached', ...DIFF_FLAGS], cwd);
}

export async function workingTreeDiff(cwd) {
  // Work from the repository root. `git diff` always covers the whole repo,
  // but `git ls-files --others` only lists files under the current directory,
  // so running from a subdirectory would silently skip an untracked .env at
  // the root.
  const root = (await git(['rev-parse', '--show-toplevel'], cwd)).trim();

  // Diff the working tree (staged + unstaged) against HEAD. A repo with no
  // commits yet has no HEAD, so compare against the empty tree instead.
  let base = 'HEAD';
  try {
    await git(['rev-parse', '--verify', '--quiet', 'HEAD'], root);
  } catch {
    base = (await git(['hash-object', '-t', 'tree', '/dev/null'], root)).trim();
  }
  const tracked = await git(['diff', ...DIFF_FLAGS, base], root);
  return tracked + (await untrackedAsDiff(root));
}

// `git diff` ignores untracked files, yet a freshly created .env is the most
// common leak. Turn each untracked, non-ignored file into an "added file" diff
// so the rest of the pipeline treats it the same way.
async function untrackedAsDiff(root) {
  const out = await git(['ls-files', '--others', '--exclude-standard', '-z'], root);
  const files = out.split('\0').filter(Boolean);
  let diff = '';
  for (const f of files) {
    const path = join(root, f);
    let st;
    try {
      // lstat, not stat: a symlink is committed as its target path, not as the
      // file it points to. Following it would read files outside the repo, and
      // a link to a FIFO or /dev/zero would hang or exhaust memory.
      st = await lstat(path);
    } catch {
      continue;
    }
    if (!st.isFile()) continue; // symlinks, FIFOs, sockets, devices
    const header = `diff --git ${quotePath(`a/${f}`)} ${quotePath(`b/${f}`)}\nnew file mode 100644\n`;
    // Large or binary files: list them like git lists a binary file, so the
    // file-name rules still see them, but do not read their content. The size
    // check comes before the read so a huge file is never loaded.
    const binary = `${header}Binary files /dev/null and ${quotePath(`b/${f}`)} differ\n`;
    if (st.size > MAX_UNTRACKED_BYTES) {
      diff += binary;
      continue;
    }
    let buf;
    try {
      buf = await readFile(path);
    } catch {
      continue;
    }
    if (buf.includes(0)) {
      diff += binary;
      continue;
    }
    const lines = buf.toString('utf8').split('\n');
    if (lines.at(-1) === '') lines.pop();
    diff += `${header}--- /dev/null\n+++ ${quotePath(`b/${f}`)}\n`;
    if (lines.length === 0) continue;
    diff += `@@ -0,0 +1,${lines.length} @@\n`;
    diff += lines.map((l) => `+${l}\n`).join('');
  }
  return diff;
}
