// Parse a unified diff and return only the lines it adds.
//
// We track the hunk's remaining old/new line counts instead of trusting the
// line prefix alone: an added line whose content starts with "++" shows up as
// "+++ ..." and would otherwise be mistaken for a file header.

const HUNK_RE = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/**
 * @param {string} text unified diff
 * @returns {{ file: string, line: number, text: string }[]}
 */
export function parseDiff(text) {
  const added = [];
  let file = null;
  let newLine = 0;
  let oldLeft = 0;
  let newLeft = 0;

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

    if (line.startsWith('diff ')) {
      file = null;
    } else if (line.startsWith('+++ ')) {
      file = parsePath(line.slice(4));
    } else {
      const m = HUNK_RE.exec(line);
      if (m) {
        oldLeft = m[2] === undefined ? 1 : Number(m[2]);
        newLine = Number(m[3]);
        newLeft = m[4] === undefined ? 1 : Number(m[4]);
      }
    }
  }
  return added;
}

function parsePath(raw) {
  let p = raw;
  if (p.startsWith('"')) {
    // git quotes paths with special characters, C-style.
    p = p
      .slice(1, p.lastIndexOf('"'))
      .replace(/\\(["\\tn])/g, (_, ch) => ({ t: '\t', n: '\n' })[ch] ?? ch);
  } else {
    p = p.replace(/\t.*$/, ''); // GNU diff appends "\t<timestamp>"
  }
  if (p === '/dev/null') return null; // deleted file: nothing added
  return p.startsWith('b/') ? p.slice(2) : p;
}
