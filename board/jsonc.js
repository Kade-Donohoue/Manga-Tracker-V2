/**
 * Minimal JSONC (JSON with comments) parser: `//` and `/* *\/` comments and trailing commas.
 * Same as kumo/src/jsonc.ts. Comments and trailing commas become spaces, so positions in a
 * JSON.parse error still match the file.
 */
function parseJsonc(text) {
  const out = text.split('');
  const blank = (from, to) => {
    for (let i = from; i < to; i++) if (out[i] !== '\n' && out[i] !== '\r') out[i] = ' ';
  };

  let i = 0;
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
  return JSON.parse(out.join(''));
}

module.exports = { parseJsonc };
