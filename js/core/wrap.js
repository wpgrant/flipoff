/**
 * Wrap text to a fixed width, optionally truncating to a maximum number of lines.
 * Words longer than the width are split so nothing is lost.
 */
export function wrapLines(text, width, maxLines = Infinity) {
  const words = String(text).toUpperCase().split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';

  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;

    if (candidate.length <= width) {
      line = candidate;
      continue;
    }

    if (line) {
      lines.push(line);
      line = '';
    }

    let rest = word;
    while (rest.length > width) {
      lines.push(rest.slice(0, width));
      rest = rest.slice(width);
    }
    line = rest;
  }

  if (line) lines.push(line);

  if (lines.length > maxLines) {
    return lines.slice(0, maxLines).map((l, i) =>
      i === maxLines - 1 ? l.slice(0, width) : l
    );
  }

  return lines;
}
