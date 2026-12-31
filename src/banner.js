import { readFileSync } from 'node:fs';
import { BEHIND, FRONT, GLYPHS, NAME } from './banner-art.js';

/** What godwit is, in one line; the help starts with it. */
export const TAGLINE = 'godwit builds one approved feature at a time.';

const version = () => JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

/** The picture's colours: exact for a terminal that has them all, and the nearest of the 256 that every terminal has. */
const COLOURS = {
  C: ['184;80;32', 166], B: ['220;112;48', 166], L: ['240;164;98', 208], // the breast
  W: ['112;74;48', 137], D: ['72;50;38', 236], F: ['212;172;124', 223], // the wing
  P: ['228;132;120', 174], T: ['118;110;118', 243], K: ['16;14;14', 16], // the bill and the eye
  G: ['128;128;134', 245], R: ['44;140;180', 31], S: ['95;175;215', 74], // the legs and the water
};

/** Where the name and the words under it start, and the narrowest terminal that has room for them. */
const WORDS = { line: 6, column: 31 };
const WIDTH = WORDS.column + TAGLINE.length;

/** Whether styles may be used on a stream: https://no-color.org */
const coloured = (stream, env) => Boolean(stream.isTTY) && !env.NO_COLOR && env.TERM !== 'dumb';

export function stylesFor(stream, env = process.env) {
  const style = (code) => (text) => (coloured(stream, env) ? `\x1b[${code}m${text}\x1b[0m` : text);
  return { bold: style(1), dim: style(2) };
}

/** How a letter's colour is written, in front (38) or behind (48). */
function painter(env) {
  const exact = ['truecolor', '24bit'].includes(env.COLORTERM);
  return (letter, place) => (exact ? `${place};2;${COLOURS[letter][0]}` : `${place};5;${COLOURS[letter][1]}`);
}

/** The picture's lines, each a list of characters. Without colours only the shape is left. */
function picture(stream, env) {
  const paint = painter(env);
  return GLYPHS.map((line, y) => [...line].map((glyph, x) => {
    const [front, behind] = [FRONT[y][x], BEHIND[y][x] ?? ' '];
    if (glyph === ' ') return glyph;
    if (!coloured(stream, env)) return behind === ' ' ? glyph : '█';
    return `\x1b[${paint(front, 38)}${behind === ' ' ? '' : `;${paint(behind, 48)}`}m${glyph}\x1b[0m`;
  }));
}

/** The lines the help opens with: the bird for a human at a terminal, only the tagline for an agent or a pipe. */
export function opening(stream, env = process.env) {
  if (!stream.isTTY || env.TERM === 'dumb' || (stream.columns || 80) < WIDTH) return [TAGLINE];
  const lines = picture(stream, env);
  const name = (text) => (coloured(stream, env) ? `\x1b[${painter(env)('B', 38)}m${text}\x1b[0m` : text);
  [...NAME.map(name), '', TAGLINE, stylesFor(stream, env).dim(version())].forEach((words, i) => {
    const line = lines[WORDS.line + i];
    if (!words) return;
    while (line.length < WORDS.column) line.push(' ');
    line.push(words);
  });
  return ['', ...lines.map((l) => l.join(''))];
}
