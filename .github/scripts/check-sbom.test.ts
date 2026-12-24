import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkSbom } from '#scripts/check-sbom';

const manifest = { name: 'permit-fe-sdk', version: '2.0.0', dependencies: { axios: '1.0.0' } };
const lockfile = `
---
importers:
  .:
    packageManagerDependencies:
      pnpm: {version: 12.0.0}
---
importers:
  .:
    dependencies:
      axios: {version: 1.0.0(debug@4.0.0)}
    devDependencies:
      vitest: {version: 5.0.0}
  demo_server:
    dependencies:
      express: {version: 5.0.0}
snapshots:
  axios@1.0.0(debug@4.0.0):
    dependencies:
      follow-redirects: 1.0.0(debug@4.0.0)
  follow-redirects@1.0.0(debug@4.0.0):
    optionalDependencies:
      debug: 4.0.0
  debug@4.0.0: {}
  express@5.0.0: {}
  vitest@5.0.0: {}
`;

function component(name: string, version: string) {
  const purl = `pkg:npm/${name}@${version}`;
  return { name, version, type: 'library', purl, 'bom-ref': purl };
}

const sdk = component(manifest.name, manifest.version);
const axios = component('axios', '1.0.0');
const redirects = component('follow-redirects', '1.0.0');
const debug = component('debug', '4.0.0');
const report = {
  bomFormat: 'CycloneDX',
  specVersion: '1.6',
  metadata: { component: sdk },
  components: [debug, axios, redirects],
  dependencies: [
    { ref: axios.purl, dependsOn: [redirects.purl] },
    { ref: debug.purl, dependsOn: [] },
    { ref: redirects.purl, dependsOn: [debug.purl] },
    { ref: sdk.purl, dependsOn: [axios.purl] },
  ],
};

test('accepts only the SDK production graph, including optional transitive dependencies', () => {
  checkSbom(report, manifest, lockfile);
});

test('rejects a different SDK, report format or component identity', () => {
  for (const change of [
    { bomFormat: 'SPDX' },
    { specVersion: '1.5' },
    { metadata: { component: component('demo', manifest.version) } },
    { metadata: { component: component(manifest.name, '1.0.0') } },
    { components: [debug, redirects, { ...axios, version: '1.0.1' }] },
    { components: [debug, redirects, { ...axios, 'bom-ref': debug.purl }] },
  ]) {
    assert.throws(() => checkSbom({ ...report, ...change }, manifest, lockfile));
  }
});

test('rejects missing, duplicated, demo and development components', () => {
  for (const components of [
    [],
    [axios, redirects],
    [...report.components, debug],
    [...report.components, component('express', '5.0.0')],
    [...report.components, component('vitest', '5.0.0')],
  ]) {
    assert.throws(() => checkSbom({ ...report, components }, manifest, lockfile), /components/u);
  }
});

test('requires every graph edge and a single entry per package', () => {
  const rest = report.dependencies.slice(1);
  for (const dependencies of [
    rest,
    [...rest, { ref: axios.purl, dependsOn: [debug.purl] }],
    [...report.dependencies, { ref: debug.purl, dependsOn: [] }],
    [...report.dependencies.slice(0, -1), { ref: sdk.purl, dependsOn: [] }],
  ]) {
    assert.throws(() => checkSbom({ ...report, dependencies }, manifest, lockfile));
  }
});

test('fails closed on malformed YAML, a missing snapshot or stale pins', () => {
  assert.throws(() => checkSbom(report, manifest, '['), /parse/u);
  const missing = lockfile.replace('debug@4.0.0: {}', '');
  assert.throws(() => checkSbom(report, manifest, missing), /Missing locked dependency/u);
  const stale = { ...manifest, dependencies: { axios: '1.0.1' } };
  assert.throws(() => checkSbom(report, stale, lockfile), /pins/u);
});
