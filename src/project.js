import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { EXIT, GodwitError, bullets } from './core.js';
import { ID_PATTERN, parseArchitecture, parseSpec } from './docs.js';
import { commitOf, readAllAt, readAt, tryGit } from './git.js';

export const ARCHITECTURE = 'architecture.md';
export const FEATURES = 'docs/features';
export const GRAPH = `${FEATURES}/graph.json`;
/** Everything the human said, and what the reviewer expects from it. */
export const INTENT = `${FEATURES}/intent.md`;
export const REVIEW = `${FEATURES}/review.md`;
export const WORKFLOW = '.github/workflows/godwit.yml';

/** Where a feature's files are. */
export function paths(id) {
  const dir = `${FEATURES}/${id}`;
  return { dir, spec: `${dir}/spec.md`, review: `${dir}/review.md`, trial: `${dir}/trial.json`, lock: `${dir}/lock.json`, decisions: `${dir}/decisions.md`, evidence: `${dir}/evidence` };
}

export const branchOf = (id) => `feature/${id}`;

/** Files that are not code: a change to them leaves what was found on the feature's code valid. */
export const isNote = (id) => (path) => path === INTENT || path === paths(id).decisions || path.startsWith(`${paths(id).evidence}/`);

/**
 * The repository `cwd` is in, or the only one set up for godwit right below it: a Project's thread starts one level
 * above its clone. Null when there is none.
 */
export function findRoot(cwd) {
  const root = tryGit(cwd, 'rev-parse', '--show-toplevel');
  if (root) return existsSync(join(root, ARCHITECTURE)) ? root : null;
  const below = readdirSync(cwd, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => join(cwd, d.name))
    .filter((d) => existsSync(join(d, '.git')) && existsSync(join(d, ARCHITECTURE)));
  return below.length === 1 ? below[0] : null;
}

/** The project around `cwd`: { root, base, baseRef, prepare, build, gates, testRoots, oneFile, manyFiles, stack, product, policy }. */
export function openProject(cwd) {
  const root = findRoot(cwd);
  if (!root) throw new GodwitError(`No ${ARCHITECTURE} here: this is not a repository set up for godwit.`, EXIT.HUMAN);
  const arch = usable(ARCHITECTURE, parseArchitecture(readFileSync(join(root, ARCHITECTURE), 'utf8')));
  return { root, ...arch, baseRef: `origin/${arch.base}` };
}

/** What a parser returned, or an error that lists what is wrong with the document. */
function usable(path, parsed) {
  if (parsed.errors.length) throw new GodwitError(`${path} cannot be used:\n${bullets(parsed.errors).join('\n')}`, EXIT.HUMAN);
  return parsed;
}

const documentAt = (project, ref, path, parse) => usable(path, parse(readable(project, ref, path)));

/** A file's text in a commit; throws when it is not there. */
export function readable(project, ref, path) {
  const text = readAt(project.root, ref, path);
  if (text === null) throw new GodwitError(`${path} is not in ${ref}.`, EXIT.HUMAN);
  return text;
}

export const specAt = (project, ref, id) => documentAt(project, ref, paths(id).spec, parseSpec);

/** The specs of several features in a commit, read in one call, as a map from id. */
export function specsAt(project, ref, ids) {
  const texts = readAllAt(project.root, ref, ids.map((id) => paths(id).spec));
  return new Map(ids.map((id, i) => {
    if (texts[i] === null) throw new GodwitError(`${paths(id).spec} is not in ${ref}.`, EXIT.HUMAN);
    return [id, usable(paths(id).spec, parseSpec(texts[i]))];
  }));
}

/** spec.md as the working tree has it. */
export function draftSpec(project, id) {
  const file = join(project.root, paths(id).spec);
  if (!existsSync(file)) throw new GodwitError(`${paths(id).spec} does not exist.`);
  return usable(paths(id).spec, parseSpec(readFileSync(file, 'utf8')));
}

const quote = (s) => (/^[\w./@+-]+$/.test(s) ? s : `'${s.replaceAll('\'', '\'\\\'\'')}'`);

/** The command that runs several test files at once. */
export const manyCommand = (project, files) => project.manyFiles.replaceAll('{paths}', () => files.map(quote).join(' '));

/** The command that runs one test file. */
export function testCommand(project, file) {
  const name = file.slice(file.lastIndexOf('/') + 1);
  return project.oneFile
    .replaceAll('{path}', () => quote(file))
    .replaceAll('{name}', () => quote(name))
    .replaceAll('{stem}', () => quote(name.replace(/(.)\.[^.]*$/, '$1')));
}

/** The one feature id a command was called with. */
export function requireId(positionals, usage) {
  const [id, ...more] = positionals;
  if (!id || more.length || !ID_PATTERN.test(id)) throw new GodwitError(`Usage: ${usage}`, EXIT.USAGE);
  return id;
}

export function requireBase(project) {
  if (!commitOf(project.root, project.baseRef)) {
    throw new GodwitError(`${project.baseRef} is not here: an approval is a merge into it. Fetch it (git fetch origin ${project.base}).`, EXIT.HUMAN);
  }
}
