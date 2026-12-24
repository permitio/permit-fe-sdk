import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseAllDocuments } from 'yaml';

interface Manifest {
  name: string;
  version: string;
  dependencies: Record<string, string>;
}

interface Snapshot {
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}

interface Lockfile {
  importers: { '.': { dependencies: Record<string, { version: string }> } };
  snapshots: Record<string, Snapshot>;
}

interface Component {
  type: string;
  name: string;
  version: string;
  purl: string;
  'bom-ref': string;
}

interface Sbom {
  bomFormat: string;
  specVersion: string;
  metadata: { component: Component };
  components: Component[];
  dependencies: { ref: string; dependsOn: string[] }[];
}

function packageRef(name: string, version: string) {
  return `pkg:npm/${name}@${version}`;
}

function componentRef(component: Component) {
  const ref = packageRef(component.name, component.version);
  assert.equal(component.type, 'library');
  assert.equal(component.purl, ref);
  assert.equal(component['bom-ref'], ref);
  return ref;
}

function productionGraph(manifest: Manifest, lockfile: string) {
  // pnpm records its own installation first and the workspace in the final YAML document.
  const workspace = parseAllDocuments(lockfile).at(-1);
  assert.ok(workspace && !workspace.errors.length, 'Cannot parse the pnpm workspace lockfile.');
  const { importers, snapshots } = workspace.toJS() as Lockfile;
  const graph = new Map<string, string[]>();

  function visit(name: string, version: string): string {
    // The peer suffix selects a snapshot but is absent from CycloneDX package URLs.
    const ref = packageRef(name, version.replace(/\(.*/u, ''));
    if (graph.has(ref)) return ref;
    const snapshot = snapshots[`${name}@${version}`];
    assert.ok(snapshot, `Missing locked dependency ${name}@${version}.`);
    const children: string[] = [];
    graph.set(ref, children);
    const dependencies = { ...snapshot.dependencies, ...snapshot.optionalDependencies };
    for (const [child, locked] of Object.entries(dependencies)) {
      children.push(visit(child, locked));
    }
    return ref;
  }

  const direct = Object.entries(importers['.'].dependencies).map(([name, { version }]) =>
    visit(name, version),
  );
  const declared = Object.entries(manifest.dependencies).map(([name, version]) =>
    packageRef(name, version),
  );
  assert.deepEqual(direct.toSorted(), declared.toSorted(), 'Check the SDK dependency pins.');
  graph.set(packageRef(manifest.name, manifest.version), direct);
  return graph;
}

/** Require the SDK identity and every production component and edge in pnpm's CycloneDX report. */
export function checkSbom(sbom: Sbom, manifest: Manifest, lockfile: string): void {
  assert.equal(sbom.bomFormat, 'CycloneDX');
  assert.equal(sbom.specVersion, '1.6');
  const root = packageRef(manifest.name, manifest.version);
  assert.equal(componentRef(sbom.metadata.component), root, 'Wrong SDK in the SBOM.');
  const graph = productionGraph(manifest, lockfile);
  const components = sbom.components.map(componentRef);
  const expected = [...graph.keys()].filter((ref) => ref !== root);
  assert.deepEqual(components.toSorted(), expected.toSorted(), 'Check production SBOM components.');
  for (const { ref, dependsOn } of sbom.dependencies) {
    const children = graph.get(ref);
    assert.ok(children, `Unexpected or duplicate SBOM entry for ${ref}.`);
    assert.deepEqual(dependsOn.toSorted(), children.toSorted(), `Wrong dependencies for ${ref}.`);
    graph.delete(ref);
  }
  assert.equal(graph.size, 0, 'Missing SBOM dependency entries.');
}

if (import.meta.main) {
  checkSbom(
    JSON.parse(readFileSync('candidate/sbom.cdx.json', 'utf8')),
    JSON.parse(readFileSync('package.json', 'utf8')),
    readFileSync('pnpm-lock.yaml', 'utf8'),
  );
}
