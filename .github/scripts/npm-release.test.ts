import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import {
  checkFiles,
  checkLicense,
  publishArgs,
  publishIfMissing,
  releaseChannel,
  verifyPublished,
} from '#scripts/npm-release';

const name = 'permit-fe-sdk';
const version = '1.10.0';
const archive = Buffer.from('tested archive');
const integrity = `sha512-${createHash('sha512').update(archive).digest('base64')}`;
const latest = '1.9.0';

const failed = async () => new Response('', { status: 503 });
const unexpectedWait = async () => assert.fail('permanent errors must not retry');
const mismatch = async () => Buffer.from('other bytes');

function registry(extra: Record<string, unknown> = {}, dates = {}): typeof fetch {
  return async () =>
    Response.json({
      name,
      'dist-tags': { latest },
      time: { [latest]: '2026-01-01', ...dates },
      versions: { [latest]: { name, version: latest }, ...extra },
    });
}

test('npm publish takes a local tarball path instead of a GitHub repository shorthand', () => {
  const [command, target] = publishArgs('latest');
  assert.equal(command, 'publish');
  assert.equal(target, './candidate/sdk.tgz');
});

test('only a confirmed new version can be published and retries read without writing', async () => {
  let writes = 0;
  const publish = async () => {
    writes += 1;
  };
  await publishIfMissing(version, archive, publish, registry());
  assert.equal(writes, 1);
  let clock = 0;
  let reads = 0;
  await verifyPublished(
    version,
    archive,
    async (target, timeout) => {
      assert.equal(target, version);
      assert.equal(timeout, 60_000);
      reads += 1;
      if (reads === 1)
        throw Object.assign(new Error('registry unavailable'), {
          stderr: 'npm error code ETARGET',
        });
      if (reads === 2) throw Object.assign(new Error('registry unavailable'), { code: 'E503' });
      return archive;
    },
    () => clock,
    async (delay) => {
      clock += delay;
    },
  );
  assert.equal(clock, 30_000);
  assert.equal(reads, 3);
  const matching = registry({ [version]: { name, version, dist: { integrity } } });
  await publishIfMissing(version, archive, publish, matching);
  assert.equal(writes, 1);
});

test('an unknown registry state, integrity conflict or a rollback never writes', async () => {
  let writes = 0;
  const publish = async () => {
    writes += 1;
  };
  await assert.rejects(publishIfMissing(version, archive, publish, failed), /HTTP 503/u);
  for (const invalid of [{ name }, { name: 'wrong', versions: {} }, null]) {
    const incomplete = async () => Response.json(invalid);
    await assert.rejects(publishIfMissing(version, archive, publish, incomplete), /Incomplete/u);
  }
  const missing = registry({}, { [version]: '2026-06-01' });
  await assert.rejects(publishIfMissing(version, archive, publish, missing), /Incomplete/u);
  const conflict = registry({ [version]: { name, version, dist: { integrity: 'wrong' } } });
  await assert.rejects(publishIfMissing(version, archive, publish, conflict), /integrity/u);
  await assert.rejects(publishIfMissing('1.8.0', archive, publish, registry()), /latest/u);
  assert.equal(writes, 0);
});

test('permanent download failures and different bytes stop immediately', async () => {
  await assert.rejects(
    verifyPublished(version, archive, mismatch, Date.now, unexpectedWait),
    /differs/u,
  );
  for (const code of ['E401', 'E403', 'EINTEGRITY']) {
    const failure = Object.assign(new Error('permanent'), { code });
    const download = async (): Promise<Buffer> => {
      throw failure;
    };
    await assert.rejects(
      verifyPublished(version, archive, download, Date.now, unexpectedWait),
      failure,
    );
  }
});

test('registry propagation has a hard ten minute limit, including the last attempt', async () => {
  let clock = 0;
  let reads = 0;
  const download = async (_version: string, timeout: number): Promise<Buffer> => {
    reads += 1;
    assert.equal(timeout, Math.min(60_000, 600_000 - clock));
    throw Object.assign(new Error('registry unavailable'), { code: 'E404' });
  };
  const wait = async (delay: number) => {
    clock += delay;
  };
  await assert.rejects(
    verifyPublished(version, archive, download, () => clock, wait),
    /permit-fe-sdk@1\.10\.0 within 10 minutes.*Re-run failed jobs/u,
  );
  assert.equal(clock, 600_000);
  assert.equal(reads, 40);
});

test('release channels require a matching version and prerelease flag', () => {
  assert.equal(releaseChannel('v1.10.0', version, false), 'latest');
  assert.equal(releaseChannel('1.10.0', version, false), 'latest');
  assert.equal(releaseChannel('1.10.0-rc.1', '1.10.0-rc.1', true), 'rc');
  assert.throws(() => releaseChannel('v1.9.0', version, false));
  assert.throws(() => releaseChannel('1.10.0', version, true));
  assert.throws(() => releaseChannel('1.10.0-beta.2', '1.10.0-beta.2', false));
  for (const invalid of ['0.0.0-ci', '1.2.3-rc.01', 'v1.2.3-rc.1', '1.0.0-rc.1-extra']) {
    assert.throws(() => releaseChannel(invalid, invalid, true));
  }
});

test('the archive excludes fixtures and includes all declarations and runtime entry points', () => {
  const files = [
    'package/LICENSE',
    'package/README.md',
    'package/package.json',
    'package/lib/index.js',
    'package/lib/types.js',
    'package/lib/index.d.ts',
    'package/lib/types.d.ts',
    'package/lib/service.js',
    'package/lib/service.d.ts',
    'package/lib/transport.js',
    'package/lib/transport.d.ts',
  ];
  checkFiles(files);
  assert.throws(() => checkFiles(files.slice(1)));
  assert.throws(() => checkFiles([...files, 'package/LICENSE-APACHE']));
  assert.throws(() => checkFiles([...files, 'package/lib/test.js']));
  assert.throws(() => checkFiles([...files.slice(1), 'package/lib/unknown.js']));
  assert.throws(() => checkFiles([...files.slice(1), 'package/lib/unknown.d.ts']));
  assert.throws(() => checkFiles([...files.slice(1), 'package/README.md']));
});

test('the archive must declare Apache-2.0 and ship the reviewed license', () => {
  const text = Buffer.from('reviewed license');
  checkLicense('Apache-2.0', text, text);
  for (const license of [undefined, 'MIT', 'MIT OR Apache-2.0']) {
    assert.throws(() => checkLicense(license, text, text), /Apache-2.0/u);
  }
  assert.throws(() => checkLicense('Apache-2.0', Buffer.from('other'), text), /LICENSE/u);
});
