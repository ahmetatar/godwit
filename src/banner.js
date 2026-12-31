import { readFileSync } from 'node:fs';

/** What godwit is, in one line; the help starts with it. */
export const TAGLINE = 'godwit builds one approved feature at a time.';

const version = () => JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const BIRD = [
  '          __',
  "         ( o)-------'",
  '    ____/ /',
  '  =(_____/',
  '     |  |',
  '  ~~~~~~~~~~~~~~~',
];

const NAME = [
  ' ██████╗  ██████╗ ██████╗ ██╗    ██╗██╗████████╗',
  '██╔════╝ ██╔═══██╗██╔══██╗██║    ██║██║╚══██╔══╝',
  '██║  ███╗██║   ██║██║  ██║██║ █╗ ██║██║   ██║',
  '██║   ██║██║   ██║██║  ██║██║███╗██║██║   ██║',
  '╚██████╔╝╚██████╔╝██████╔╝╚███╔███╔╝██║   ██║',
  ' ╚═════╝  ╚═════╝ ╚═════╝  ╚══╝╚══╝ ╚═╝   ╚═╝',
];
/** From gold to the rust of a godwit in summer, a colour for each line of the name. */
const SUNSET = [220, 214, 208, 202, 166, 130];

/** Where the name starts, and the narrowest terminal that has room for it. */
const COLUMN = 25;
const WIDTH = COLUMN + Math.max(...NAME.map((l) => l.length));

/** Styles for a terminal, or none at all: https://no-color.org */
export function stylesFor(stream, env = process.env) {
  const on = Boolean(stream.isTTY) && !env.NO_COLOR && env.TERM !== 'dumb';
  const style = (code) => (text) => (on ? `\x1b[${code}m${text}\x1b[0m` : text);
  return { bold: style(1), dim: style(2), bird: style(33), water: style(36), name: (text, i) => style(`38;5;${SUNSET[i]}`)(text) };
}

/** The lines the help opens with: the bird for a human at a terminal, only the tagline for an agent or a pipe. */
export function opening(stream, env = process.env) {
  if (!stream.isTTY || env.TERM === 'dumb') return [TAGLINE];
  const { dim, bird, water, name } = stylesFor(stream, env);
  const wide = (stream.columns || 80) >= WIDTH;
  const picture = BIRD.map((line, i) => {
    const drawn = (i === BIRD.length - 1 ? water : bird)(line);
    return wide ? drawn + ' '.repeat(COLUMN - line.length) + name(NAME[i], i) : drawn;
  });
  return ['', ...picture, '', `  ${TAGLINE} ${dim(version())}`];
}
