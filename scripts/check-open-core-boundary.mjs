import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const DEFAULT_ROOT = fileURLToPath(new URL('../', import.meta.url));
const SKIP_DIRS = new Set([
  'node_modules',
  '.next',
  'dist',
  '.turbo',
  'coverage',
  'test-results',
  'playwright-report',
  '.git',
]);
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);
const COMMERCIAL_ENV_PATTERN =
  /STRIPE_|POSTHOG_|NEXT_PUBLIC_POSTHOG_|OPENGEN_BILLING_|OPENGEN_HERO_|RESEND_|OPENGEN_GITHUB_|OPENGEN_EMAIL_OTP_|OPENGEN_TRIAL_CREDIT_|OPENGEN_LEGAL_PUBLICATION_|GCP_WORKLOAD_IDENTITY_|GCP_SERVICE_ACCOUNT_|OPENGEN_NOTIFICATION_EMAIL_/;

export function hasForbiddenPackageName(name) {
  return (
    name === 'stripe' ||
    name.startsWith('stripe/') ||
    name === 'posthog' ||
    name.startsWith('posthog-') ||
    name.startsWith('posthog/') ||
    name.startsWith('@posthog/') ||
    name === '@vercel/oidc' ||
    name.startsWith('@vercel/oidc/') ||
    name.startsWith('@opengen/ee-')
  );
}

function lockfileKeyPackageNames(pkgKey) {
  const names = [];
  const parts = String(pkgKey ?? '').split('/');
  for (let i = 0; i < parts.length; i += 1) {
    if (parts[i] !== 'node_modules') continue;
    const next = parts[i + 1];
    if (!next) continue;
    if (next.startsWith('@') && parts[i + 2]) {
      names.push(`${next}/${parts[i + 2]}`);
    } else {
      names.push(next);
    }
  }
  return names;
}

export function isForbiddenLockfileEntry(pkgKey, meta) {
  const pkgName = String(meta?.name ?? '');
  return (
    pkgKey === 'ee' ||
    pkgKey.startsWith('ee/') ||
    pkgKey.includes('/ee/') ||
    pkgKey === 'internal' ||
    pkgKey.startsWith('internal/') ||
    pkgKey.includes('/internal/') ||
    lockfileKeyPackageNames(pkgKey).some((name) => hasForbiddenPackageName(name)) ||
    hasForbiddenPackageName(pkgName)
  );
}

function stripCommentsPreservingStrings(source) {
  let out = '';
  let i = 0;
  const len = source.length;
  while (i < len) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      i += 2;
      while (i < len && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      out += ch;
      i += 1;
      while (i < len) {
        const cur = source[i];
        out += cur;
        if (cur === '\\') {
          i += 1;
          if (i < len) {
            out += source[i];
            i += 1;
          }
          continue;
        }
        if (quote === '`' && cur === '$' && source[i + 1] === '{') {
          // Keep template expression content scanned normally; closing brace resumes template.
          i += 1;
          out += '{';
          i += 1;
          let depth = 1;
          while (i < len && depth > 0) {
            const inner = source[i];
            if (inner === '{') depth += 1;
            else if (inner === '}') depth -= 1;
            out += inner;
            i += 1;
          }
          continue;
        }
        i += 1;
        if (cur === quote) break;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function extractModuleSpecifiers(code) {
  const cleaned = stripCommentsPreservingStrings(code);
  const specifiers = [];
  const patterns = [
    // import ... from 'spec' | export ... from 'spec'
    /(?:^|[\s;{}(),])(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g,
    // import 'spec' (side-effect)
    /(?:^|[\s;{}()])import\s+['"]([^'"]+)['"]/g,
    // dynamic import('spec')
    /(?:^|[^\w$.])import\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    // require('spec')
    /(?:^|[^\w$.])require\s*\(\s*['"]([^'"]+)['"]\s*\)/g,
    // vi.mock('spec') / vi.doMock('spec')
    /\bvi\.(?:doM|m)ock\s*\(\s*['"]([^'"]+)['"]/g,
  ];
  for (const regex of patterns) {
    let match;
    while ((match = regex.exec(cleaned)) !== null) {
      if (match[1]) specifiers.push(match[1]);
    }
  }
  return specifiers;
}

function isForbiddenSpecifier(specifier, fileAbsPath, rootAbs) {
  if (hasForbiddenPackageName(specifier)) return true;
  const normalized = specifier.replaceAll('\\', '/');
  if (
    normalized === 'ee' ||
    normalized.startsWith('ee/') ||
    normalized.includes('/ee/') ||
    normalized === 'internal' ||
    normalized.startsWith('internal/') ||
    normalized.includes('/internal/')
  ) {
    return true;
  }
  if (normalized.startsWith('.')) {
    const resolved = resolve(dirname(fileAbsPath), normalized);
    const rel = relative(rootAbs, resolved).split(sep).join('/');
    if (
      rel === 'ee' ||
      rel.startsWith('ee/') ||
      rel === 'internal' ||
      rel.startsWith('internal/')
    ) {
      return true;
    }
  }
  return false;
}

function walkFiles(rootAbs, relDir, out = []) {
  const absDir = resolve(rootAbs, relDir);
  if (!existsSync(absDir)) return out;
  for (const entry of readdirSync(absDir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const relPath = relDir ? `${relDir}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      walkFiles(rootAbs, relPath, out);
    } else if (entry.isFile()) {
      out.push(relPath);
    }
  }
  return out;
}

function checkManifestDependencies(pkgJson, fileLabel, failures) {
  for (const section of [
    'dependencies',
    'devDependencies',
    'peerDependencies',
    'optionalDependencies',
  ]) {
    const deps = pkgJson[section];
    if (!deps || typeof deps !== 'object') continue;
    for (const depName of Object.keys(deps)) {
      if (hasForbiddenPackageName(depName)) {
        failures.push(`${fileLabel}: forbidden ${section} entry "${depName}"`);
      }
    }
  }
}

export function checkOpenCoreBoundary(rootDir = DEFAULT_ROOT) {
  const rootAbs = resolve(rootDir);
  const failures = [];

  // 1. Root LICENSE must remain standard Apache-2.0
  const rootLicensePath = resolve(rootAbs, 'LICENSE');
  if (!existsSync(rootLicensePath)) {
    failures.push('Missing root LICENSE');
  } else {
    const licenseText = readFileSync(rootLicensePath, 'utf8');
    const requiredMarkers = [
      'Apache License',
      'Version 2.0, January 2004',
      'http://www.apache.org/licenses/',
      'TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION',
      'END OF TERMS AND CONDITIONS',
    ];
    for (const marker of requiredMarkers) {
      if (!licenseText.includes(marker)) {
        failures.push(`LICENSE: missing standard Apache-2.0 marker "${marker}"`);
      }
    }
    if (/proprietary|All rights reserved|UNLICENSED|third-party hosted/i.test(licenseText)) {
      failures.push('LICENSE: unexpected non-Apache restriction or proprietary notice found');
    }
  }

  // 2. Root package.json check
  const rootPkgPath = resolve(rootAbs, 'package.json');
  let rootPkg = null;
  if (!existsSync(rootPkgPath)) {
    failures.push('Missing root package.json');
  } else {
    rootPkg = JSON.parse(readFileSync(rootPkgPath, 'utf8'));
    if (rootPkg.license !== 'Apache-2.0') {
      failures.push(
        `package.json: expected license "Apache-2.0", got ${JSON.stringify(rootPkg.license)}`,
      );
    }
    checkManifestDependencies(rootPkg, 'package.json', failures);
  }

  // 3. Scan packages/ (including packages/docs/), apps/, scripts/, skills/, plugins/, examples/
  const scannedRoots = ['packages', 'apps', 'scripts', 'skills', 'plugins', 'examples'];
  let scannedFiles = 0;

  for (const scopeDir of scannedRoots) {
    const files = walkFiles(rootAbs, scopeDir);
    for (const relPath of files) {
      scannedFiles += 1;
      const absPath = resolve(rootAbs, relPath);
      const ext = relPath.includes('.') ? relPath.slice(relPath.lastIndexOf('.')) : '';

      if (relPath.endsWith('/package.json') || relPath === 'package.json') {
        const pkg = JSON.parse(readFileSync(absPath, 'utf8'));
        if (scopeDir === 'packages' || scopeDir === 'apps') {
          const depth = relPath.split('/').length;
          if (depth === 3 && pkg.license !== 'Apache-2.0') {
            failures.push(
              `${relPath}: expected license "Apache-2.0", got ${JSON.stringify(pkg.license)}`,
            );
          }
        }
        checkManifestDependencies(pkg, relPath, failures);
        continue;
      }

      if (ext === '.json') {
        const content = readFileSync(absPath, 'utf8');
        try {
          const parsed = JSON.parse(content);
          if (relPath.endsWith('/tsconfig.json') || relPath === 'tsconfig.json') {
            const serialized = JSON.stringify(parsed);
            if (/@opengen\/ee-|(?:^|["/])ee\/|(?:^|["/])internal\//.test(serialized)) {
              failures.push(`${relPath}: references proprietary ee/ or internal/ paths`);
            }
          }
        } catch {
          failures.push(`${relPath}: invalid JSON`);
        }
        continue;
      }

      if (SOURCE_EXTENSIONS.has(ext)) {
        const content = readFileSync(absPath, 'utf8');
        const specifiers = extractModuleSpecifiers(content);
        for (const spec of specifiers) {
          if (isForbiddenSpecifier(spec, absPath, rootAbs)) {
            failures.push(`${relPath}: forbidden import/require/export "${spec}"`);
          }
        }
        if (relPath === 'apps/web/next.config.ts') {
          // Ensure ee/ references in next.config.ts remain strictly gated on OPENGEN_EDITION === 'ee'
          if (!content.includes("process.env.OPENGEN_EDITION === 'ee'")) {
            failures.push(
              'apps/web/next.config.ts: ee/ aliasing must remain gated on OPENGEN_EDITION === "ee"',
            );
          }
        }
      }
    }
  }

  // Ensure packages/docs manifest is present and Apache-2.0 whenever packages/docs/ exists
  const docsDir = resolve(rootAbs, 'packages/docs');
  if (existsSync(docsDir) && lstatSync(docsDir).isDirectory()) {
    const docsPkgPath = resolve(docsDir, 'package.json');
    if (!existsSync(docsPkgPath)) {
      failures.push('packages/docs/package.json: missing core package manifest');
    }
  }

  // 4. Enterprise / exported-OSS state verification
  const eeDir = resolve(rootAbs, 'ee');
  const internalDir = resolve(rootAbs, 'internal');
  const eeExists = existsSync(eeDir) && lstatSync(eeDir).isDirectory();
  const internalExists = existsSync(internalDir) && lstatSync(internalDir).isDirectory();

  if (eeExists) {
    const eeLicensePath = resolve(eeDir, 'LICENSE');
    if (!existsSync(eeLicensePath)) {
      failures.push('ee/LICENSE: missing proprietary license file');
    } else {
      const eeLicense = readFileSync(eeLicensePath, 'utf8');
      if (!/proprietary|All rights reserved/i.test(eeLicense)) {
        failures.push('ee/LICENSE: expected proprietary ownership notice');
      }
    }
    for (const entry of readdirSync(eeDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || SKIP_DIRS.has(entry.name)) continue;
      const pkgPath = resolve(eeDir, entry.name, 'package.json');
      if (!existsSync(pkgPath)) continue;
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
      if (pkg.private !== true) {
        failures.push(`ee/${entry.name}/package.json: must set "private": true`);
      }
      if (pkg.license !== 'UNLICENSED') {
        failures.push(
          `ee/${entry.name}/package.json: must set "license": "UNLICENSED", got ${JSON.stringify(pkg.license)}`,
        );
      }
    }
    if (internalExists && !existsSync(resolve(internalDir, 'LICENSE'))) {
      failures.push('internal/LICENSE: missing proprietary license file');
    }
  } else {
    // Exported OSS repo checks
    if (internalExists) {
      failures.push('Exported OSS tree must not contain internal/');
    }
    if (existsSync(resolve(rootAbs, 'infra'))) {
      failures.push('Exported OSS tree must not contain infra/');
    }
    if (existsSync(resolve(rootAbs, 'deploy/cloud'))) {
      failures.push('Exported OSS tree must not contain deploy/cloud/');
    }
    for (const privateWorkflow of ['.github/workflows/sync-oss.yml']) {
      if (existsSync(resolve(rootAbs, privateWorkflow))) {
        failures.push(`Exported OSS tree must not contain ${privateWorkflow}`);
      }
    }
    if (rootPkg) {
      const workspaces = Array.isArray(rootPkg.workspaces) ? rootPkg.workspaces : [];
      for (const ws of workspaces) {
        if (String(ws).includes('ee/') || String(ws) === 'ee' || String(ws).includes('internal')) {
          failures.push(`package.json: exported OSS workspaces must not include "${ws}"`);
        }
      }
      for (const [scriptName, scriptCmd] of Object.entries(rootPkg.scripts ?? {})) {
        if (/(?:^|[\s/'"])ee\/|@opengen\/ee-|@vercel\/oidc|\bstripe\b/i.test(String(scriptCmd))) {
          failures.push(
            `package.json: exported OSS script "${scriptName}" must not reference ee/, @opengen/ee-, @vercel/oidc, or stripe`,
          );
        }
      }
    }

    const lockPath = resolve(rootAbs, 'package-lock.json');
    if (existsSync(lockPath)) {
      const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
      for (const [pkgKey, meta] of Object.entries(lock.packages ?? {})) {
        if (isForbiddenLockfileEntry(pkgKey, meta)) {
          failures.push(`package-lock.json: forbidden entry "${pkgKey}"`);
        }
        for (const depSection of [
          'dependencies',
          'devDependencies',
          'peerDependencies',
          'optionalDependencies',
        ]) {
          for (const depName of Object.keys(meta?.[depSection] ?? {})) {
            if (hasForbiddenPackageName(depName)) {
              failures.push(
                `package-lock.json: "${pkgKey}" references forbidden ${depSection} "${depName}"`,
              );
            }
          }
        }
      }
    }

    const tsconfigPath = resolve(rootAbs, 'tsconfig.json');
    if (existsSync(tsconfigPath)) {
      const tsconfigText = readFileSync(tsconfigPath, 'utf8');
      if (/ee\/|@opengen\/ee-|internal\//.test(tsconfigText)) {
        failures.push(
          'tsconfig.json: exported OSS tree must not contain ee/, @opengen/ee-*, or internal/ entries',
        );
      }
    }

    const vitestPath = resolve(rootAbs, 'vitest.config.ts');
    if (existsSync(vitestPath)) {
      const vitestText = readFileSync(vitestPath, 'utf8');
      if (/ee\/|internal\//.test(vitestText)) {
        failures.push(
          'vitest.config.ts: exported OSS tree must not contain ee/ or internal/ entries',
        );
      }
    }

    const envExamplePath = resolve(rootAbs, '.env.example');
    if (existsSync(envExamplePath)) {
      const envExampleText = readFileSync(envExamplePath, 'utf8');
      if (COMMERCIAL_ENV_PATTERN.test(envExampleText)) {
        failures.push(
          '.env.example: exported OSS tree must not contain commercial Stripe/Billing/Hero/Auth/Cloud variables',
        );
      }
    }
  }

  return { ok: failures.length === 0, failures, scannedFiles, eeExists };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  let targetRoot = DEFAULT_ROOT;
  const rootFlagIndex = args.indexOf('--root');
  if (rootFlagIndex !== -1) {
    const candidate = args[rootFlagIndex + 1];
    if (!candidate) {
      console.error('Usage: node scripts/check-open-core-boundary.mjs [--root <dir>]');
      process.exit(2);
    }
    targetRoot = resolve(candidate);
  }
  const result = checkOpenCoreBoundary(targetRoot);
  if (!result.ok) {
    console.error(
      'Open Core boundary check failed:\n' + result.failures.map((f) => `- ${f}`).join('\n'),
    );
    process.exitCode = 1;
  } else {
    console.log(
      `Open Core boundary check passed (${result.scannedFiles} OSS files checked; mode=${result.eeExists ? 'monorepo-ee' : 'exported-oss'}).`,
    );
  }
}
