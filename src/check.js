import { execFile } from 'node:child_process';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { readmeCalls, workflowCalls } from './references.js';

const exec = promisify(execFile);

async function git(cwd, args, message) {
  try {
    const { stdout } = await exec('git', args, { cwd, windowsHide: true });
    return stdout;
  } catch (error) {
    const detail = error.stderr?.trim() || error.message;
    throw new Error(`${message} ${detail}`, { cause: error });
  }
}

function scriptNames(text, source) {
  let manifest;
  try {
    manifest = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new Error(`Invalid JSON in ${source}.`);
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw new Error(`Expected a package object in ${source}.`);
  }
  const { scripts } = manifest;
  if (scripts === undefined) return new Set();
  if (!scripts || typeof scripts !== 'object' || Array.isArray(scripts)) {
    throw new Error(`Expected a scripts object in ${source}.`);
  }
  return new Set(Object.keys(scripts));
}

async function optionalRead(operation, fallback) {
  try {
    return await operation();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return fallback;
  }
}

export async function check(cwd, base) {
  const root = (await git(cwd, ['rev-parse', '--show-toplevel'], 'Run inside a Git working tree.')).replace(/\r?\n$/, '');
  const target = (await git(root, ['rev-parse', '--verify', '--end-of-options', `${base}^{commit}`],
    `Cannot resolve base ${JSON.stringify(base)}. Fetch the branch or pass --base <ref>.`)).trim();
  const ancestor = (await git(root, ['merge-base', 'HEAD', target],
    'Cannot find a common ancestor. Fetch more Git history and try again.')).trim();

  const baselineManifest = await git(root, ['ls-tree', '--name-only', ancestor, '--', 'package.json'],
    'Cannot inspect the base commit.');
  if (!baselineManifest.trim()) return [];

  const baseline = await git(root, ['show', `${ancestor}:package.json`], 'Cannot read the base package.json.');
  const current = await readFile(join(root, 'package.json'), 'utf8');
  const currentNames = scriptNames(current, 'package.json');
  const removed = new Set([...scriptNames(baseline, 'the base package.json')].filter((name) => !currentNames.has(name)));
  if (removed.size === 0) return [];

  const readme = await optionalRead(() => readFile(join(root, 'README.md'), 'utf8'), '');
  const findings = readmeCalls(readme).map((call) => ({ ...call, path: 'README.md' }));
  const workflows = join(root, '.github', 'workflows');
  const files = await optionalRead(() => readdir(workflows, { withFileTypes: true }), []);
  for (const name of files.filter((file) => file.isFile() && /\.ya?ml$/i.test(file.name)).map((file) => file.name).sort()) {
    const path = `.github/workflows/${name}`;
    const source = await readFile(join(workflows, name), 'utf8');
    findings.push(...workflowCalls(source, path).map((call) => ({ ...call, path })));
  }

  return findings.filter(({ script }) => removed.has(script));
}
