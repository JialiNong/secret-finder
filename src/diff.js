// Parse a unified diff and return the files it touches and the lines it adds.
//
// We track the hunk's remaining old/new line counts instead of trusting the
// line prefix alone: an added line whose content starts with "++" shows up as
// "+++ ..." and would otherwise be mistaken for a file header.
//
// The parser fails closed. Input it cannot read (colored output, a combined
// merge diff, text that is not a diff at all) throws instead of returning an
// empty result, because "no findings" from unread input looks like "clean".

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
const BINARY_RE = /^Binary files (.+) and (.+) differ$/;

export class DiffFormatError extends Error {}

/**
 * @param {string} text unified diff
 * @returns {{
 *   files: string[],
 *   added: { file: string, line: number, text: string }[],
 * }} files: every path the change adds or modifies (binary files included);
 *    added: the added lines with their new-file line numbers
 */
export function parseDiff(text) {
  const added = [];
  const files = new Set();
  let file = null;
  let newLine = 0;
  let oldLeft = 0;
  let newLeft = 0;
  let sawDiff = false;

  for (const raw of text.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;

    if (oldLeft > 0 || newLeft > 0) {
      const c = line[0];
      if (c === '+') {
        if (file) added.push({ file, line: newLine, text: line.slice(1) });
        newLine++;
        newLeft--;
        continue;
      }
      if (c === '-') {
        oldLeft--;
        continue;
      }
      if (c === ' ' || line === '') {
        // Context line. Some tools strip the single space from blank lines.
        newLine++;
        oldLeft--;
        newLeft--;
        continue;
      }
      if (c === '\\') continue; // "\ No newline at end of file"
      // Malformed hunk: stop counting and treat this line as a header.
      oldLeft = 0;
      newLeft = 0;
    }

    // Outside a hunk. Content lines that start with these never get here.
    if (line.startsWith('\x1b[')) {
      throw new DiffFormatError('the diff contains color codes; produce it with --no-color');
    }
    if (line.startsWith('diff --cc ') || line.startsWith('diff --combined ') || line.startsWith('@@@')) {
      throw new DiffFormatError(
        'combined merge diffs are not supported; use `git show --diff-merges=first-parent <rev>` or --commit',
      );
    }

    if (line.startsWith('diff ')) {
      file = null;
      sawDiff = true;
    } else if (line.startsWith('+++ ')) {
      file = parsePath(line.slice(4));
      if (file) files.add(file);
      sawDiff = true;
    } else if (line.startsWith('--- ')) {
      sawDiff = true;
    } else {
      const bin = BINARY_RE.exec(line);
      if (bin) {
        const p = parsePath(bin[2]);
        if (p) files.add(p);
        sawDiff = true;
        continue;
      }
      const m = HUNK_RE.exec(line);
      if (m) {
        oldLeft = m[2] === undefined ? 1 : Number(m[2]);
        newLine = Number(m[3]);
        newLeft = m[4] === undefined ? 1 : Number(m[4]);
        sawDiff = true;
      }
    }
  }

  if (!sawDiff && text.trim() !== '') {
    throw new DiffFormatError('the input is not a unified diff');
  }
  return { files: [...files], added };
}

function parsePath(raw) {
  let p = raw;
  if (p.startsWith('"')) {
    p = unquoteC(p.slice(1, p.lastIndexOf('"')));
  } else {
    p = p.replace(/\t.*$/, ''); // GNU diff appends "\t<timestamp>"
  }
  if (p === '/dev/null') return null; // deleted file: nothing added
  return p.startsWith('b/') ? p.slice(2) : p;
}

// git quotes unusual paths C-style. With core.quotepath on (the default),
// non-ASCII bytes become octal escapes: "caf\303\251.txt" is "café.txt".
const ESCAPES = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13 };

function unquoteC(s) {
  const chars = Array.from(s); // code points, so emoji stay whole
  const bytes = [];
  for (let i = 0; i < chars.length; i++) {
    if (chars[i] !== '\\' || i === chars.length - 1) {
      bytes.push(...Buffer.from(chars[i]));
      continue;
    }
    const next = chars[++i];
    const octal = /^[0-7]{3}/.exec(chars.slice(i, i + 3).join(''));
    if (octal) {
      bytes.push(parseInt(octal[0], 8));
      i += 2;
    } else {
      bytes.push(...(ESCAPES[next] ? [ESCAPES[next]] : Buffer.from(next)));
    }
  }
  return Buffer.from(bytes).toString('utf8');
}

/** Quote a path the way git does when it holds quotes, backslashes or control characters. */
export function quotePath(p) {
  if (!/["\\\x00-\x1f\x7f]/.test(p)) return p;
  const escaped = p.replace(/[\\"\x00-\x1f\x7f]/g, (ch) => {
    const code = ch.charCodeAt(0);
    const named = { 7: 'a', 8: 'b', 9: 't', 10: 'n', 11: 'v', 12: 'f', 13: 'r' }[code];
    if (ch === '\\' || ch === '"') return '\\' + ch;
    return named ? '\\' + named : '\\' + code.toString(8).padStart(3, '0');
  });
  return `"${escaped}"`;
}
