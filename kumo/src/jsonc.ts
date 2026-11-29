/**
 * Minimal JSONC (JSON with comments) parser: `//` and `/* *\/` comments and trailing commas.
 * Comments and trailing commas are replaced with spaces (newlines kept), so positions in a
 * JSON.parse error still match the original file; a line:column is added when one is given.
 */
export function parseJsonc(text: string): unknown {
  const out = text.split('');
  const blank = (from: number, to: number) => {
    for (let i = from; i < to; i++) if (out[i] !== '\n' && out[i] !== '\r') out[i] = ' ';
  };

  let i = 0;
  /** Index of the last comma outside a string, while only whitespace/comments follow it */
  let pendingComma = -1;
  while (i < text.length) {
    const ch = text[i];
    const next = text[i + 1];

    if (ch === '"') {
      pendingComma = -1;
      i++;
      while (i < text.length && text[i] !== '"') i += text[i] === '\\' ? 2 : 1;
      i++;
    } else if (ch === '/' && next === '/') {
      const end = text.indexOf('\n', i);
      const stop = end === -1 ? text.length : end;
      blank(i, stop);
      i = stop;
    } else if (ch === '/' && next === '*') {
      const end = text.indexOf('*/', i + 2);
      const stop = end === -1 ? text.length : end + 2;
      blank(i, stop);
      i = stop;
    } else if (ch === ',') {
      pendingComma = i;
      i++;
    } else if (ch === '}' || ch === ']') {
      if (pendingComma !== -1) out[pendingComma] = ' ';
      pendingComma = -1;
      i++;
    } else {
      if (!/\s/.test(ch)) pendingComma = -1;
      i++;
    }
  }
  const cleaned = out.join('');
  try {
    return JSON.parse(cleaned);
  } catch (err) {
    const message = (err as Error).message;
    const pos = /position (\d+)/.exec(message);
    if (!pos || /\bline \d+/.test(message)) throw err;
    const before = text.slice(0, Number(pos[1]));
    const line = before.split('\n').length;
    const column = before.length - before.lastIndexOf('\n');
    throw new SyntaxError(`${message} (line ${line}, column ${column})`);
  }
}
