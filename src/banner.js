import { readFileSync } from 'node:fs';

/** What godwit is, in one line; the help starts with it. */
export const TAGLINE = 'godwit builds one approved feature at a time.';

const version = () => JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

/** Styles for a terminal, or none at all: https://no-color.org */
export function stylesFor(stream, env = process.env) {
  const on = Boolean(stream.isTTY) && !env.NO_COLOR && env.TERM !== 'dumb';
  const style = (code) => (text) => (on ? `\x1b[${code}m${text}\x1b[0m` : text);
  return { bold: style(1), dim: style(2), bird: style(33), water: style(36) };
}

/** The lines the help opens with: the bird for a human at a terminal, only the tagline for an agent or a pipe. */
export function opening(stream, { bold, dim, bird, water }) {
  if (!stream.isTTY) return [TAGLINE];
  return [
    '',
    bird('          __'),
    `${bird("         ( o)-------'")}    ${bold('godwit')} ${dim(version())}`,
    `${bird('    ____/ /')}              ${TAGLINE}`,
    bird('  =(_____/'),
    bird('     |  |'),
    water('  ~~~~~~~~~~~~~~~'),
  ];
}
