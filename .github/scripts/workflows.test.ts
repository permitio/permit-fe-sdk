import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';

interface Step {
  id?: string;
  if?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
  'continue-on-error'?: boolean;
}

interface Job {
  name?: string;
  needs?: string[];
  if?: string;
  uses?: string;
  'runs-on'?: string;
  'timeout-minutes'?: number;
  'continue-on-error'?: boolean;
  environment?: string;
  permissions?: Record<string, string>;
  outputs?: Record<string, string>;
  steps?: Step[];
}

interface Workflow {
  jobs: Record<string, Job>;
  on: Record<string, unknown>;
}

const directory = join(import.meta.dirname, '..', 'workflows');

function read(file: string): Workflow {
  return parse(readFileSync(join(directory, file), 'utf8')) as Workflow;
}

const ci = read('ci.yml');
const release = read('release.yml');

test('every PR runs the CI aggregate with all gates and no path filters', () => {
  assert.deepEqual(ci.on, { pull_request: null, push: { branches: ['main'] } });
  const aggregate = ci.jobs['ci'];
  assert.equal(aggregate?.name, 'CI');
  assert.equal(aggregate.if, '${{ always() }}');
  const gates = Object.keys(ci.jobs).filter((job) => job !== 'ci' && job !== 'alert');
  assert.deepEqual(aggregate.needs?.toSorted(), gates.toSorted());
  assert.equal(ci.jobs['candidate']?.uses, './.github/workflows/candidate.yml');
});

function runGate(event: string, changes: Record<string, string> = {}): number | null {
  const results: Record<string, string> = {
    candidate: 'success',
    secrets: 'success',
    review: event === 'push' ? 'skipped' : 'success',
    ...changes,
  };
  const checks = Object.fromEntries(
    Object.entries(results).map(([id, result]) => [id, { result }]),
  );
  const command = ci.jobs['ci']?.steps?.[0]?.run;
  assert.ok(command);
  return spawnSync('bash', ['-euo', 'pipefail', '-c', command], {
    env: { PATH: process.env['PATH'], GITHUB_EVENT_NAME: event, CHECKS: JSON.stringify(checks) },
  }).status;
}

test('aggregate rejects failures, cancellations and every unexpected skip', () => {
  for (const event of ['push', 'pull_request']) {
    assert.equal(runGate(event), 0);
    for (const job of ['candidate', 'secrets', 'review']) {
      for (const result of ['failure', 'cancelled', 'skipped']) {
        if (event === 'push' && job === 'review' && result === 'skipped') continue;
        assert.notEqual(runGate(event, { [job]: result }), 0, `${job} ${result} on ${event}`);
      }
    }
  }
});

test('only a published release can write to npm and verification is read-only', () => {
  assert.deepEqual(release.on, { release: { types: ['published'] } });
  assert.equal(release.jobs['candidate']?.uses, ci.jobs['candidate']?.uses);
  assert.deepEqual(release.jobs['publish']?.needs, 'candidate');
  assert.equal(release.jobs['publish']?.environment, 'production');
  assert.equal(release.jobs['publish']?.permissions?.['id-token'], 'write');
  assert.deepEqual(release.jobs['verify']?.needs, ['candidate', 'publish']);
  assert.deepEqual(release.jobs['verify']?.permissions, { contents: 'read', attestations: 'read' });
  assert.equal(release.jobs['verify']?.environment, undefined);
  assert.deepEqual(release.jobs['notify']?.needs, ['candidate', 'publish', 'verify']);
});

for (const file of readdirSync(directory).filter((path) => /\.ya?ml$/u.test(path))) {
  test(`${file} pins actions, jobs, checkouts and the publishing boundary`, () => {
    const workflow = read(file);
    for (const [id, job] of Object.entries(workflow.jobs)) {
      if (file !== 'release.yml' || id !== 'publish') {
        assert.equal(job.permissions?.['id-token'], undefined, id);
      }
      if (job.uses) continue;
      assert.equal(job['runs-on'], 'ubuntu-24.04', id);
      assert.ok((job['timeout-minutes'] ?? 0) > 0, id);
      for (const step of job.steps ?? []) {
        if (!step.uses) continue;
        assert.match(step.uses, /@[a-f\d]{40}$/u);
        if (step.uses.startsWith('actions/checkout@')) {
          assert.equal(step.with?.['persist-credentials'], false, id);
        }
        if (step.uses.startsWith('actions/setup-node@')) {
          assert.equal(step.with?.['package-manager-cache'], false, id);
        }
      }
    }
  });
}

const team = 'PERMITIO_RND_SLACK_WEBHOOK_URL';
const security = 'PERMITIO_SECURITY_ALERTS_SLACK_WEBHOOK_URL';
const messages = [
  { file: 'ci.yml', id: 'alert', message: 'checks', webhook: team },
  { file: 'release.yml', id: 'notify', message: 'release', webhook: team },
  { file: 'security.yml', id: 'notify', message: 'security-scan', webhook: security },
].map((entry) => {
  const { jobs } = read(entry.file);
  const job = jobs[entry.id];
  const steps = job?.steps ?? [];
  const post = steps.find(({ id }) => id === 'post');
  const last = steps.at(-1);
  assert.ok(job && post?.with && last?.run && last.env, entry.file);
  const { with: inputs } = post;
  return { ...entry, jobs, job, steps, post, inputs, last, script: last.run, env: last.env };
});

interface Part {
  job?: string;
  step?: string;
  file?: string;
}

function parts(inputs: Record<string, unknown>): Part[] {
  const config = JSON.parse(String(inputs['config'])) as { parts?: Part[]; jobs?: Part[] };
  return config.parts ?? config.jobs ?? [];
}

const expression = (code: string) => `\${{ ${code} }}`;
const condition = ({ if: code = '' }: Step | Job) => code.replace(/^\$\{\{ (.*) \}\}$/su, '$1');

test('only the Slack jobs read a webhook, and each posts with the pinned action', () => {
  for (const file of readdirSync(directory)) {
    const { jobs } = read(file);
    const entry = messages.find((candidate) => candidate.file === file);
    const reads = JSON.stringify(jobs).match(/\w*SLACK_WEBHOOK_URL/gu) ?? [];
    assert.deepEqual(reads, entry ? [entry.webhook, entry.webhook] : [], file);
    const posts = Object.values(jobs)
      .flatMap(({ steps = [] }) => steps)
      .filter(({ uses }) => /slack/iu.test(uses ?? ''));
    assert.deepEqual(posts, entry ? [entry.post] : [], file);
  }
  for (const { post } of messages) {
    assert.match(post.uses ?? '', /^permitio\/actions\/slack-notify@[\da-f]{40}$/u);
  }
});

for (const { file, id, message, webhook, jobs, job, steps, post, inputs, last, env } of messages) {
  test(`${file} posts whatever came before, and a refused post fails the job`, () => {
    assert.equal(inputs['webhook-url'], expression(`secrets.${webhook}`));
    assert.equal(inputs['message'], message);
    assert.equal(inputs['needs'], expression('toJSON(needs)'));
    assert.equal(inputs['dry-run'], undefined);
    for (const part of [job, ...steps]) assert.match(condition(part), /^always\(\)/u);
    for (const part of [job, post, last]) assert.equal(part['continue-on-error'], undefined);
    if (id !== 'notify') return;
    const others = Object.keys(jobs).filter((name) => name !== id);
    assert.deepEqual(new Set(job.needs), new Set(others));
  });

  // The action refuses an unknown name only when the workflow runs.
  test(`${file} reports every job it needs and names only outputs that exist`, () => {
    const named = parts(inputs).flatMap((part) => part.job ?? []);
    assert.deepEqual(named, message === 'checks' ? [] : job.needs);
    const ids = new Set(steps.map((step) => step.id));
    for (const { step } of parts(inputs)) assert.ok(!step || ids.has(step), step);
    const outputs = /\{needs\.(?<need>[\w-]+)\.outputs\.(?<name>\w+)\}/gu;
    for (const [, need = '', name = ''] of String(inputs['config']).matchAll(outputs)) {
      const { uses, outputs: own } = jobs[need] ?? {};
      const called = uses && read(uses.split('/').at(-1) ?? '').on['workflow_call'];
      const known = called ? (called as { outputs?: object }).outputs : own;
      assert.ok(known && name in known, `${need}.${name}`);
    }
  });

  test(`${file} ends with a text of its own for an action that did not start`, () => {
    assert.equal(condition(last), "always() && steps.post.outputs.outcome == ''");
    assert.equal(env['WEBHOOK'], expression(`secrets.${webhook}`));
    assert.equal(last.run, messages[0]?.script);
    // Nothing escapes the text, so it holds no branch, tag or other text from outside.
    for (const [, code = ''] of (env['TEXT'] ?? '').matchAll(/\$\{\{ (.*?) \}\}/gu)) {
      assert.match(code, /^(?:github\.repository|needs\.\w+\.result)$/u);
    }
  });
}

test('the weekly message reads the report that the audit job saves', () => {
  const { jobs, steps, inputs } = messages.at(-1) ?? assert.fail();
  const upload = jobs['audit']?.steps?.find(({ uses }) => uses?.includes('/upload-artifact@'));
  const download = steps.find(({ id }) => id === 'download');
  assert.equal(upload?.with?.['path'], `${expression('runner.temp')}/audit.json`);
  assert.equal(download?.['continue-on-error'], true);
  assert.deepEqual(download.with, {
    name: upload.with['name'],
    path: `${expression('runner.temp')}/audit`,
  });
  assert.equal(parts(inputs)[0]?.file, '{env.RUNNER_TEMP}/audit/audit.json');
});

test('the last step keeps the webhook off the command line and fails when Slack refuses', () => {
  const { script } = messages[0] ?? assert.fail();
  const webhook = 'https://hooks.slack.com/services/T000/B000/planted';
  const curl = `#!/usr/bin/env bash
set -euo pipefail
printf '%s\\n' "$@" >"$OUT/args"
cat "\${!#}" >"$OUT/config"
cat >"$OUT/payload"
exit "$STATUS"
`;
  for (const status of [0, 22]) {
    const out = mkdtempSync(join(tmpdir(), 'slack-step-'));
    try {
      writeFileSync(join(out, 'curl'), curl, { mode: 0o755 });
      const step = spawnSync('bash', ['-euo', 'pipefail', '-c', script], {
        encoding: 'utf8',
        env: {
          PATH: `${out}:${process.env['PATH']}`,
          OUT: out,
          STATUS: String(status),
          WEBHOOK: webhook,
          TEXT: 'The "scan" failed.',
          RUN: 'https://github.com/run',
        },
      });
      const saved = (name: string) => readFileSync(join(out, name), 'utf8');
      assert.equal(step.status, status);
      assert.deepEqual(JSON.parse(saved('payload')), {
        text: 'The "scan" failed. <https://github.com/run|View the run>',
      });
      assert.equal(saved('config'), `url = "${webhook}"\n`);
      assert.doesNotMatch(saved('args') + step.stdout + step.stderr, /planted/u);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }
});

test('publishing requires successful push CI on main for the tagged commit', () => {
  const gate = release.jobs['publish']?.steps?.find((step) => step.run?.includes('gh run list'));
  assert.ok(gate?.run);
  const script = `
    git() { [[ "$*" == 'merge-base --is-ancestor abc origin/main' ]]; }
    gh() {
      [[ "$*" == 'run list --workflow ci.yml --event push --branch main --commit abc --limit 1 --json conclusion,headSha' ]] || return 1
      echo "$RUNS"
    }
    ${gate.run}`;
  const good = { conclusion: 'success', headSha: 'abc' };
  function passes(runs: unknown[]) {
    const env = { PATH: process.env['PATH'], GITHUB_SHA: 'abc', RUNS: JSON.stringify(runs) };
    return spawnSync('bash', ['-euo', 'pipefail', '-c', script], { env }).status === 0;
  }
  assert.equal(passes([good]), true);
  assert.equal(passes([]), false);
  assert.equal(passes([{ ...good, headSha: 'def' }]), false);
  assert.equal(passes([{ ...good, conclusion: 'failure' }]), false);
});
