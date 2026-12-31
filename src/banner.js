import { readFileSync } from 'node:fs';

/** What godwit is, in one line; the help starts with it. */
export const TAGLINE = 'godwit builds one approved feature at a time.';

const version = () => JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

/** The picture, one character for a pixel; a line of the terminal shows two rows. */
const PIXELS = `
.......................rrr
......................ooooo
.....................rrddkor.........gg
.....................rrrrrroppp...gggg
......................rrrrooppppppgg
......................rrro
.....................rrro
.....................rrro
....................rrrro........................rr.........rr..rr
...........bbbbbbbb.rrrrr........................rr.............rr
........bbdbbdbbdbbbrrrrro......rrrrr..rrrr...rrrrr.rr...rr.rr.rrrrr
......bbdobbdobbdobbrrrrro.....rr..rr.rr..rr.rr..rr.rr.r.rr.rr..rr
.....bdobbdobbdobbdrrrrrro.....rr..rr.rr..rr.rr..rr.rr.r.rr.rr..rr
....ddbbdobbdobbdobbrrrrroo....rr..rr.rr..rr.rr..rr.rrrrrrr.rr..rr
.....ddddbbdobbdobbrrrrrroo.....rrrrr..rrrr...rrrrr..rr.rr..rr...rrr
........dddddbbrrrrrrrroo..........rr
..........dddrrrrrrrrooo.......rrrrr
.............ooooooooo
................l...l
................l...l
................l...l
................l...l
................l...l
...............cl~.cl~
..~~~~~cc~~~~~cccc~cccc~~~~~cc~~~~~~~~~~~cc~~~~~~~~~~~~~~cc~~~~~~~~~cc~~~~~
.....~~~~~~~..~~~~~~~~~~~..~~~~~~~~~..~~~~~~~~~~~~...~~~~~~~~~..~~~~~~~~~
`.trim().split('\n');

/** The pixels' colours, of the 256 that every terminal has. */
const COLOURS = { r: 166, o: 215, b: 137, d: 94, k: 16, p: 210, g: 242, l: 245, '~': 31, c: 117 };

/** Where the words under the name start, and the narrowest terminal that has room for them. */
const WORDS = { line: 9, column: 31 };
const WIDTH = WORDS.column + TAGLINE.length;

/** Whether styles may be used on a stream: https://no-color.org */
const coloured = (stream, env) => Boolean(stream.isTTY) && !env.NO_COLOR && env.TERM !== 'dumb';

export function stylesFor(stream, env = process.env) {
  const style = (code) => (text) => (coloured(stream, env) ? `\x1b[${code}m${text}\x1b[0m` : text);
  return { bold: style(1), dim: style(2) };
}

/** Two pixels, one above the other, as one character. Without colours only the shape is left, and the eye is a hole. */
function cell(top, bottom, colours) {
  const [above, below] = [top, bottom].map((p) => (colours || p !== 'k' ? COLOURS[p] : undefined));
  if (above === undefined && below === undefined) return ' ';
  if (!colours) return above === undefined ? '▄' : below === undefined ? '▀' : '█';
  if (above === undefined) return `\x1b[38;5;${below}m▄\x1b[0m`;
  return `\x1b[38;5;${above}${below === undefined ? '' : `;48;5;${below}`}m▀\x1b[0m`;
}

function picture(colours) {
  const lines = [];
  for (let y = 0; y < PIXELS.length; y += 2) {
    const [top, bottom] = [PIXELS[y], PIXELS[y + 1]];
    lines.push(Array.from({ length: Math.max(top.length, bottom.length) }, (_, x) => cell(top[x], bottom[x], colours)));
  }
  return lines;
}

/** The lines the help opens with: the bird for a human at a terminal, only the tagline for an agent or a pipe. */
export function opening(stream, env = process.env) {
  if (!stream.isTTY || env.TERM === 'dumb' || (stream.columns || 80) < WIDTH) return [TAGLINE];
  const { dim } = stylesFor(stream, env);
  const lines = picture(coloured(stream, env));
  [TAGLINE, dim(version())].forEach((words, i) => {
    const line = lines[WORDS.line + i];
    while (line.length < WORDS.column) line.push(' ');
    line.push(words);
  });
  return ['', ...lines.map((l) => l.join(''))];
}
