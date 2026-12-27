import { mkdir, realpath, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { catalog } from '../packages/catalog/src/data.js';
import {
  auditCatalogPricing,
  formatPricingAuditMarkdown,
} from '../packages/catalog/src/maintenance/pricing-audit.js';

export interface ParsedAuditCliArgs {
  providers: string[];
  jsonPath?: string;
  markdownPath?: string;
  failOnDrift: boolean;
  failOnError: boolean;
  concurrency?: number;
  deadlineMs?: number;
  help: boolean;
}

function requireOptionValue(flag: string, value: string | undefined): string {
  const trimmed = value?.trim();
  if (!trimmed || trimmed.startsWith('-')) {
    throw new Error(`Option ${flag} requires a non-flag value.`);
  }
  return trimmed;
}

export function parseAuditCliArgs(
  argv: readonly string[],
  supportedProviders: readonly string[] = catalog.providers.map((p) => p.id),
): ParsedAuditCliArgs {
  const validProviders = new Set(supportedProviders.map((p) => p.toLowerCase()));
  const providers: string[] = [];
  let jsonPath: string | undefined;
  let markdownPath: string | undefined;
  let failOnDrift = false;
  let failOnError = false;
  let concurrency: number | undefined;
  let deadlineMs: number | undefined;
  let help = false;

  const addProviders = (raw: string) => {
    const items = raw
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    if (items.length === 0) {
      throw new Error('Option --provider requires at least one provider ID.');
    }
    for (const item of items) {
      if (item.startsWith('-')) {
        throw new Error(`Invalid --provider value "${item}".`);
      }
      if (!validProviders.has(item)) {
        throw new Error(
          `Unknown provider "${item}". Supported providers: ${Array.from(validProviders).sort().join(', ')}.`,
        );
      }
      if (!providers.includes(item)) providers.push(item);
    }
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--provider') {
      addProviders(requireOptionValue('--provider', argv[++i]));
    } else if (arg.startsWith('--provider=')) {
      addProviders(requireOptionValue('--provider', arg.slice('--provider='.length)));
    } else if (arg === '--json') {
      jsonPath = requireOptionValue('--json', argv[++i]);
    } else if (arg.startsWith('--json=')) {
      jsonPath = requireOptionValue('--json', arg.slice('--json='.length));
    } else if (arg === '--markdown') {
      markdownPath = requireOptionValue('--markdown', argv[++i]);
    } else if (arg.startsWith('--markdown=')) {
      markdownPath = requireOptionValue('--markdown', arg.slice('--markdown='.length));
    } else if (arg === '--concurrency') {
      const raw = requireOptionValue('--concurrency', argv[++i]);
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 1 || n > 16) {
        throw new Error(`Option --concurrency must be an integer between 1 and 16 (got "${raw}").`);
      }
      concurrency = n;
    } else if (arg.startsWith('--concurrency=')) {
      const raw = requireOptionValue('--concurrency', arg.slice('--concurrency='.length));
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 1 || n > 16) {
        throw new Error(`Option --concurrency must be an integer between 1 and 16 (got "${raw}").`);
      }
      concurrency = n;
    } else if (arg === '--deadline-ms') {
      const raw = requireOptionValue('--deadline-ms', argv[++i]);
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 1_000 || n > 3_600_000) {
        throw new Error(
          `Option --deadline-ms must be an integer between 1000 and 3600000 (got "${raw}").`,
        );
      }
      deadlineMs = n;
    } else if (arg.startsWith('--deadline-ms=')) {
      const raw = requireOptionValue('--deadline-ms', arg.slice('--deadline-ms='.length));
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 1_000 || n > 3_600_000) {
        throw new Error(
          `Option --deadline-ms must be an integer between 1000 and 3600000 (got "${raw}").`,
        );
      }
      deadlineMs = n;
    } else if (arg === '--fail-on-drift') {
      failOnDrift = true;
    } else if (arg === '--fail-on-error') {
      failOnError = true;
    } else if (arg === '--help' || arg === '-h') {
      help = true;
    } else {
      throw new Error(`Unknown argument "${arg}". Run with --help to see supported options.`);
    }
  }

  if (jsonPath && markdownPath && resolve(jsonPath) === resolve(markdownPath)) {
    throw new Error('Options --json and --markdown must resolve to different files.');
  }

  return {
    providers,
    jsonPath,
    markdownPath,
    failOnDrift,
    failOnError,
    concurrency,
    deadlineMs,
    help,
  };
}

async function canonicalPath(filePath: string): Promise<string> {
  const abs = resolve(filePath);
  try {
    return await realpath(abs);
  } catch {
    try {
      const parentReal = await realpath(dirname(abs));
      return join(parentReal, basename(abs));
    } catch {
      return abs;
    }
  }
}

export async function assertDistinctReportPaths(
  jsonPath?: string,
  markdownPath?: string,
): Promise<void> {
  if (!jsonPath || !markdownPath) return;
  const absJson = resolve(jsonPath);
  const absMd = resolve(markdownPath);
  if (absJson === absMd) {
    throw new Error('Options --json and --markdown must resolve to different files.');
  }
  const [realJson, realMd] = await Promise.all([canonicalPath(absJson), canonicalPath(absMd)]);
  if (realJson === realMd) {
    throw new Error('Options --json and --markdown must not point to the same file.');
  }
  const [stJson, stMd] = await Promise.all([
    stat(absJson).catch(() => null),
    stat(absMd).catch(() => null),
  ]);
  if (stJson && stMd && stJson.dev === stMd.dev && stJson.ino === stMd.ino) {
    throw new Error('Options --json and --markdown must not refer to the same file.');
  }
}

async function writeReportFile(filePath: string, content: string): Promise<void> {
  const abs = resolve(filePath);
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, content, 'utf8');
}

async function main() {
  let opts: ParsedAuditCliArgs;
  try {
    opts = parseAuditCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
    return;
  }

  if (opts.help) {
    console.log(
      [
        'Usage: tsx scripts/audit-provider-pricing.ts [options]',
        '',
        'Options:',
        '  --provider <id[,id...]>   Audit specific provider(s) only (e.g. fal,replicate,google)',
        '  --json <path>             Write structured JSON audit report to path',
        '  --markdown <path>         Write Markdown summary report to path',
        '  --concurrency <1..16>     Max concurrent HTTP requests (default: 6)',
        '  --deadline-ms <ms>        Overall fetch deadline in ms before reporting remaining sources as errors (default: 600000)',
        '  --fail-on-drift           Exit with code 2 if any price drift, removed endpoint or removal date to update is detected',
        '  --fail-on-error           Exit with code 1 if any fetch or parse error occurs',
      ].join('\n'),
    );
    return;
  }

  try {
    await assertDistinctReportPaths(opts.jsonPath, opts.markdownPath);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
    return;
  }

  const report = await auditCatalogPricing({
    ...(opts.providers.length ? { providers: opts.providers } : {}),
    ...(opts.concurrency ? { concurrency: opts.concurrency } : {}),
    ...(opts.deadlineMs ? { deadlineMs: opts.deadlineMs } : {}),
  });

  const markdown = formatPricingAuditMarkdown(report);
  if (opts.jsonPath) {
    await writeReportFile(opts.jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  }
  if (opts.markdownPath) {
    await writeReportFile(opts.markdownPath, markdown);
  }

  console.log(markdown);

  if (opts.failOnDrift && report.summary.driftCount > 0) {
    process.exitCode = 2;
  } else if (
    opts.failOnError &&
    (report.summary.errorRoutes > 0 || report.summary.fetchErrors > 0)
  ) {
    process.exitCode = 1;
  }
}

const isEntrypoint =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isEntrypoint) {
  await main();
}
