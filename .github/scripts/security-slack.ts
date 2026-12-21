// security.yml passes AUDIT_FILE, AUDIT_RESULT, AUDIT_DOWNLOAD, GITLEAKS_RESULT,
// GITLEAKS_FINDINGS and the DEPENDABOT_OPEN and DEPENDABOT_OLDEST_DAYS outputs.
// Notifications include only counts and advisory identifiers from those reports.
import { readFile } from 'node:fs/promises';
import { type Finding, parseAudit } from '#scripts/pnpm-audit';
import {
  type Block,
  codeSpan,
  contextBlock,
  ended,
  type Env,
  escapeMrkdwn,
  fitLines,
  header,
  type Io,
  type JobResult,
  jobResult,
  optionalCount,
  plural,
  processIo,
  required,
  runContext,
  runStep,
  section,
  type SlackPayload,
  type RunContext,
} from '#scripts/slack';

export const SECRET_NAME = 'PERMITIO_SECURITY_ALERTS_SLACK_WEBHOOK_URL';
const levels = {
  critical: 'CRITICAL',
  high: 'HIGH',
  moderate: 'MEDIUM',
  low: 'LOW',
  info: 'LOW',
} as const;

type AuditReport =
  | { state: 'read'; findings: Finding[] }
  | { state: 'missing' }
  | { state: 'unreadable' };

interface WeeklyRun {
  context: RunContext;
  audit: { result: JobResult; download: JobResult; report: AuditReport };
  gitleaks: { result: JobResult; findings: number | null };
  dependabot: { open: number | null; oldestDays: number | null };
}

async function readReport(path: string): Promise<AuditReport> {
  try {
    const report = JSON.parse(await readFile(path, 'utf8'));
    return { state: 'read', findings: parseAudit(report) };
  } catch (error) {
    const missing = error instanceof Error && 'code' in error && error.code === 'ENOENT';
    return { state: missing ? 'missing' : 'unreadable' };
  }
}

async function weeklyRun(env: Env): Promise<WeeklyRun> {
  return {
    context: runContext(env),
    audit: {
      result: jobResult(env, 'AUDIT_RESULT'),
      download: jobResult(env, 'AUDIT_DOWNLOAD'),
      report: await readReport(required(env, 'AUDIT_FILE')),
    },
    gitleaks: {
      result: jobResult(env, 'GITLEAKS_RESULT'),
      findings: optionalCount(env, 'GITLEAKS_FINDINGS'),
    },
    dependabot: {
      open: optionalCount(env, 'DEPENDABOT_OPEN'),
      oldestDays: optionalCount(env, 'DEPENDABOT_OLDEST_DAYS'),
    },
  };
}

function auditField({ result, download, report }: WeeklyRun['audit']): string {
  if (result !== 'success') return `:x: Audit ${ended(result)}.`;
  if (download !== 'success') return `:x: Report download ${ended(download)}.`;
  if (report.state !== 'read') return `:x: Report ${report.state}.`;
  if (!report.findings.length) return ':white_check_mark: No advisories.';
  return `:warning: ${plural(report.findings.length, 'advisory', 'advisories')}.`;
}

function gitleaksField({ result, findings }: WeeklyRun['gitleaks']): string {
  if (result !== 'success') return `:x: Scan or upload ${ended(result)}.`;
  if (findings === null) return ':x: Missing result.';
  if (!findings) return ':white_check_mark: No findings.';
  return `:warning: ${plural(findings, 'finding', 'findings')} to review in code scanning.`;
}

function dependabotField({ open, oldestDays }: WeeklyRun['dependabot']): string {
  if (open === null || (open > 0 && oldestDays === null)) return ':x: Queue unavailable.';
  if (!open) return ':white_check_mark: No open pull requests.';
  const age = oldestDays ?? 0;
  const icon = age > 7 ? ':warning:' : ':inbox_tray:';
  return `${icon} ${open} open. Oldest is ${plural(age, 'day', 'days')} old.`;
}

/** A quiet run requires results from every scanner, including a successful queue lookup. */
export function buildWeeklyMessage(run: WeeklyRun): SlackPayload | null {
  const { audit, gitleaks, dependabot, context } = run;
  const findings = audit.report.state === 'read' ? audit.report.findings : [];
  const incomplete =
    audit.result !== 'success' ||
    audit.download !== 'success' ||
    audit.report.state !== 'read' ||
    gitleaks.result !== 'success' ||
    gitleaks.findings === null ||
    dependabot.open === null ||
    (dependabot.open > 0 && dependabot.oldestDays === null);
  if (!incomplete && !findings.length && !gitleaks.findings) return null;
  const failed = audit.report.state !== 'read' && gitleaks.findings === null;
  const severe = findings.some(({ severity }) => severity === 'critical' || severity === 'high');
  const alert = incomplete || severe;
  const title = alert ? ':rotating_light: Security alert' : ':information_source: Security notice';
  const summary = failed ? 'Weekly scan failed for' : 'Weekly security scan of';
  const target = `${escapeMrkdwn(context.repo)} (${escapeMrkdwn(context.branch)})`;
  const text = `${title} · ${summary} ${target}`;
  const fields = [
    `*pnpm audit*\n${auditField(audit)}`,
    `*Gitleaks (full history)*\n${gitleaksField(gitleaks)}`,
    `*Dependabot queue*\n${dependabotField(dependabot)}`,
  ];
  const blocks: Block[] = [
    alert ? header(`${title} · ${summary} ${context.repo}`) : section(text),
    { type: 'section', fields: fields.map((field) => ({ type: 'mrkdwn', text: field })) },
  ];
  if (failed) blocks.push(section(`<${context.runUrl}|The run> produced no scan results.`));
  if (findings.length) {
    const lines = findings.map(
      (item) => `• ${levels[item.severity]} ${escapeMrkdwn(item.name)} · ${codeSpan(item.id)}`,
    );
    blocks.push(section(`*Advisories*\n${fitLines(lines, 10)}`));
  }
  blocks.push(contextBlock(context));
  return { text, blocks, unfurl_links: false, unfurl_media: false };
}

/** Publish the weekly summary. Slack errors and invalid inputs fail the workflow step. */
export async function main(io: Io): Promise<number> {
  return runStep(io, async () => {
    const payload = buildWeeklyMessage(await weeklyRun(io.env));
    if (!payload) return { nothing: 'Weekly scans passed with no findings.' };
    return {
      payload,
      what: 'the weekly security report',
      secretName: SECRET_NAME,
      notConfigured: `Set ${SECRET_NAME} to receive weekly security reports.`,
    };
  });
}

if (import.meta.main) process.exitCode = await main(processIo());
