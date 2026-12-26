import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { strict as assert } from 'node:assert';

function snippets(path: string) {
  const source = readFileSync(path, 'utf8');
  return Array.from(source.matchAll(/^```ts\r?\n([\s\S]*?)^```/gmu), (match) => {
    const code = match[1]?.trim();
    assert.ok(code, `Empty TypeScript example in ${path}`);
    return code;
  });
}

const readme = snippets('README.md');
const migration = snippets('MIGRATION.md');
assert.equal(readme.length, 2, 'Expected the client and attribute examples in README.md');
assert.equal(migration.length, 2, 'Expected the 1.x and 2.x migration examples');

// Resolve self-imports against the built package, without the source aliases in tsconfig.json.
const directory = mkdtempSync('tests/examples-');
try {
  const usage = join(directory, 'usage.ts');
  const upgrade = join(directory, 'upgrade.ts');
  writeFileSync(usage, readme.join('\n'));
  const current = migration[1];
  assert.ok(current);
  writeFileSync(upgrade, current);
  const manifest = import.meta.resolve('typescript/package.json');
  execFileSync(
    process.execPath,
    [
      fileURLToPath(new URL('./bin/tsc', manifest)),
      '--ignoreConfig',
      '--noEmit',
      '--strict',
      '--module',
      'NodeNext',
      '--target',
      'ES2022',
      usage,
      upgrade,
    ],
    { stdio: 'inherit' },
  );
} finally {
  rmSync(directory, { recursive: true });
}

const declarations = ['index', 'types', 'transport'].map((entry) => {
  const source = readFileSync(`lib/${entry}.d.ts`, 'utf8').trim();
  assert.ok(source, `Missing declarations for ${entry}`);
  const path = entry === 'index' ? 'permit-fe-sdk' : `permit-fe-sdk/lib/${entry}`;
  return [`## \`${path}\``, '', '```ts', source, '```'].join('\n');
});
writeFileSync('lib/API.md', ['# UI Permissions SDK API', ...declarations].join('\n\n') + '\n');
