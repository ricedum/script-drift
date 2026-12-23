import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../bin/script-drift.js', import.meta.url));

function fixture(t, scripts) {
  const cwd = mkdtempSync(join(tmpdir(), 'script-drift-test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const write = (path, content) => writeFileSync(join(cwd, path), content);
  const manifest = (value) => write('package.json', JSON.stringify({ scripts: value }));
  const git = (...args) => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
  };
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], { cwd, encoding: 'utf8' });

  git('init', '-q', '--initial-branch=main');
  git('config', 'user.name', 'Script Drift Test');
  git('config', 'user.email', 'script-drift-test@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  manifest(scripts);
  git('add', 'package.json');
  git('commit', '-qm', 'Initial manifest');
  git('switch', '-qc', 'feature');
  mkdirSync(join(cwd, '.github', 'workflows'), { recursive: true });

  return { manifest, git, run, write };
}

test('reports removed root scripts in README and workflow run steps', (t) => {
  const { manifest, run, write } = fixture(t, { 'test:e2e': 'node test.js', 'lint': 'node lint.js' });
  manifest({ lint: 'node new-lint.js' });
  write('README.md', [
    '# Example', '```bash', 'npm run test:e2e', 'npm run absent', 'npm run lint', '```',
    '```console', '$ npm run-script "test:e2e"', 'npm run test:e2e', '```',
    '```bash', 'cd packages/web', 'npm run test:e2e', '```',
    '```bash', 'npm run test:e2e --if-present', 'npm run test:e2e -w web', '```', '',
  ].join('\r\n'));
  write('.github/workflows/ci.yml', [
    'on: [push]', 'jobs:', '  root:', '    runs-on: ubuntu-latest', '    steps:',
    '      - name: npm run test:e2e', '        run: npm ci', '      - run: |',
    '          npm run test:e2e -- --if-present', '          npm run test:e2e',
    '      - run: npm run test:e2e', '        working-directory: packages/web',
    '      - run: npm run test:e2e', '        shell: python',
    '  workspace:', '    defaults:', '      run:', '        working-directory: packages/web',
    '    steps:', '      - run: npm run test:e2e', '      - run: npm run test:e2e', '        working-directory: .', '',
  ].join('\n'));

  const result = run('--base', 'main');
  assert.equal(result.status, 1, result.stderr);
  assert.deepEqual(result.stdout.trim().split(/\r?\n/), [
    'README.md:3  npm run test:e2e  (script removed)',
    'README.md:8  npm run test:e2e  (script removed)',
    '.github/workflows/ci.yml:8  npm run test:e2e  (script removed)',
    '.github/workflows/ci.yml:21  npm run test:e2e  (script removed)',
  ]);
});

test('uses the merge base rather than reporting scripts only present on an advanced base branch', (t) => {
  const { manifest, git, run, write } = fixture(t, { existing: 'node index.js' });
  git('switch', '-q', 'main');
  manifest({ existing: 'node index.js', 'base-only': 'node base.js' });
  git('commit', '-qam', 'Advance main');
  git('switch', '-q', 'feature');
  write('README.md', '```sh\nnpm run base-only\nnpm run old-typo\n```\n');

  const result = run('--base', 'main');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /No references to removed npm scripts/);
});

test('returns an error for a missing base and malformed checked workflow', (t) => {
  const { manifest, run, write } = fixture(t, { test: 'node test.js' });
  const unresolved = run('--base', 'missing-branch');
  assert.equal(unresolved.status, 2);
  assert.match(unresolved.stderr, /Cannot resolve base "missing-branch"/);

  manifest({});
  write('.github/workflows/ci.yaml', 'jobs: [');
  const invalid = run('--base', 'main');
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /\.github\/workflows\/ci\.yaml:/);
});
