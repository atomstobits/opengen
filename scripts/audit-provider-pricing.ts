import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  auditCatalogPricing,
  formatPricingAuditMarkdown,
} from '../packages/catalog/src/maintenance/pricing-audit.js';

function parseArgs(argv: readonly string[]): {
  providers: string[];
  jsonPath?: string;
  markdownPath?: string;
  failOnDrift: boolean;
  failOnError: boolean;
  concurrency?: number;
} {
  const providers: string[] = [];
  let jsonPath: string | undefined;
  let markdownPath: string | undefined;
  let failOnDrift = false;
  let failOnError = false;
  let concurrency: number | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--provider' && argv[i + 1]) {
      providers.push(
        ...argv[++i]!.split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      );
    } else if (arg.startsWith('--provider=')) {
      providers.push(
        ...arg
          .slice('--provider='.length)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
      );
    } else if (arg === '--json' && argv[i + 1]) {
      jsonPath = argv[++i]!;
    } else if (arg.startsWith('--json=')) {
      jsonPath = arg.slice('--json='.length);
    } else if (arg === '--markdown' && argv[i + 1]) {
      markdownPath = argv[++i]!;
    } else if (arg.startsWith('--markdown=')) {
      markdownPath = arg.slice('--markdown='.length);
    } else if (arg === '--concurrency' && argv[i + 1]) {
      const n = Number(argv[++i]!);
      if (Number.isInteger(n) && n >= 1 && n <= 16) concurrency = n;
    } else if (arg === '--fail-on-drift') {
      failOnDrift = true;
    } else if (arg === '--fail-on-error') {
      failOnError = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        [
          'Usage: tsx scripts/audit-provider-pricing.ts [options]',
          '',
          'Options:',
          '  --provider <id[,id...]>   Audit specific provider(s) only (e.g. fal,replicate,google)',
          '  --json <path>             Write structured JSON audit report to path',
          '  --markdown <path>         Write Markdown summary report to path',
          '  --concurrency <1..16>     Max concurrent HTTP requests (default: 6)',
          '  --fail-on-drift           Exit with code 2 if any price drift or removed endpoint is detected',
          '  --fail-on-error           Exit with code 1 if any fetch or parse error occurs',
        ].join('\n'),
      );
      process.exit(0);
    }
  }

  return { providers, jsonPath, markdownPath, failOnDrift, failOnError, concurrency };
}

async function writeReportFile(filePath: string, content: string): Promise<void> {
  const abs = resolve(filePath);
  await mkdir(dirname(abs), { recursive: true });
  await writeFile(abs, content, 'utf8');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const report = await auditCatalogPricing({
    ...(opts.providers.length ? { providers: opts.providers } : {}),
    ...(opts.concurrency ? { concurrency: opts.concurrency } : {}),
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
  } else if (opts.failOnError && report.summary.errorRoutes > 0) {
    process.exitCode = 1;
  }
}

await main();
