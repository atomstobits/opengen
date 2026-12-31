import prettier from 'prettier';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const defaultRoot = fileURLToPath(new URL('../', import.meta.url));

const DOC_SECTIONS = new Set(['getting-started', 'concepts', 'guides', 'reference']);
const DOC_PAGE_SECTIONS = new Set(['getting-started', 'concepts', 'reference']);
const DOC_SCHEMA_TYPES = new Set(['TechArticle', 'HowTo', 'FAQPage']);
const DOC_TOPICS = new Set([
  'quickstart',
  'models',
  'generation',
  'pricing',
  'assets',
  'webhooks',
  'recovery',
  'analytics',
  'privacy',
  'mcp-cli',
]);
const SECTION_ORDER = {
  'getting-started': 0,
  concepts: 1,
  guides: 2,
  reference: 3,
};

const RETIRED_API_PATH_PATTERN =
  /\/v1\/(?:companies|assets\/(?:upload|list|import|reuse)|quotes)(?=[/?#`'")\],;\s]|$)/g;
const LEGACY_WEB_LINK_PATTERN =
  /(?:^|(?<=[\s("'`]|https:\/\/opengen\.dev|\{\{ORIGIN\}\}))(?:\/agents(?:\/[^\s)"'`#?]*)?|(?<!\/docs)\/guides(?:\/[^\s)"'`#?]*)?)(?=[#?)"'`\s]|$)/g;
const MIGRATION_CONTEXT_PATTERN =
  /\b(?:migrat(?:e|ed|es|ing|ion)|deprecat(?:e|ed|es|ing|ion)|retir(?:e|ed|es|ing)|removed|replaced|no longer|legacy|changelog|breaking)\b/i;

const KNOWN_STATIC_ROUTES = new Set([
  '/',
  '/docs',
  '/docs/api',
  '/docs/clients',
  '/docs/llms.txt',
  '/llms.txt',
  '/llms-full.txt',
  '/skill.md',
  '/openapi.json',
  '/sitemap.xml',
  '/feed.xml',
  '/robots.txt',
  '/health',
  '/models',
  '/examples',
  '/pricing',
  '/providers',
  '/playground',
  '/playground/compare',
  '/start',
  '/app',
  '/app/keys',
  '/app/providers',
  '/dashboard',
  '/billing',
  '/auth/login',
  '/about',
  '/contact',
  '/privacy',
  '/terms',
  '/feedback',
  '/mcp',
  '/mcp/readonly',
  '/oauth/authorize',
  '/oauth/token',
  '/oauth/register',
  '/oauth/revoke',
  '/.well-known/webhook-jwks.json',
  '/.well-known/oauth-authorization-server',
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-protected-resource/mcp',
  '/.well-known/oauth-protected-resource/mcp/readonly',
  '/.well-known/mcp/server-card.json',
  '/.well-known/mcp.json',
  '/.well-known/api-catalog',
  '/.well-known/glama.json',
  '/mcp/.well-known/glama.json',
  '/mcp/readonly/.well-known/glama.json',
]);

function normalizeNewlines(raw) {
  return raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function unquoteYamlString(raw) {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    const inner = trimmed.slice(1, -1);
    let out = '';
    for (let i = 0; i < inner.length; i += 1) {
      const ch = inner[i];
      if (ch === '\\' && i + 1 < inner.length) {
        const next = inner[i + 1];
        if (next === 'n') out += '\n';
        else if (next === 'r') out += '\r';
        else if (next === 't') out += '\t';
        else if (next === '"' || next === '\\' || next === '/') out += next;
        else out += `\\${next}`;
        i += 1;
      } else {
        out += ch;
      }
    }
    return out;
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replaceAll("''", "'");
  }
  return trimmed;
}

function hasUnescapedClosingDoubleQuote(text) {
  if (text.length < 2 || !text.endsWith('"')) return false;
  let backslashes = 0;
  for (let idx = text.length - 2; idx >= 0 && text[idx] === '\\'; idx -= 1) {
    backslashes += 1;
  }
  return backslashes % 2 === 0;
}

function parseInlineYamlArray(raw) {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) {
    throw new Error(`Invalid inline YAML array: ${raw}`);
  }
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return [];
  const items = [];
  let current = '';
  let quote = null;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (quote === '"') {
      current += ch;
      if (ch === '\\' && i + 1 < inner.length) {
        current += inner[i + 1];
        i += 1;
      } else if (ch === '"') {
        quote = null;
      }
      continue;
    }
    if (quote === "'") {
      current += ch;
      if (ch === "'" && inner[i + 1] === "'") {
        current += inner[i + 1];
        i += 1;
      } else if (ch === "'") {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === ',') {
      const item = unquoteYamlString(current);
      if (item.length > 0) items.push(item);
      current = '';
    } else {
      current += ch;
    }
  }
  if (quote !== null) throw new Error(`Unterminated quoted item in YAML array: ${raw}`);
  const trailing = unquoteYamlString(current);
  if (trailing.length > 0) items.push(trailing);
  return items;
}

function foldBlockLines(lines) {
  const out = [];
  let paragraph = [];
  const flushParagraph = () => {
    if (paragraph.length > 0) {
      out.push(paragraph.join(' '));
      paragraph = [];
    }
  };
  for (const line of lines) {
    if (line.trim() === '') {
      flushParagraph();
      if (out.length > 0 && out[out.length - 1] !== '') out.push('');
    } else if (/^\s+/.test(line)) {
      flushParagraph();
      out.push(line);
    } else {
      paragraph.push(line.trim());
    }
  }
  flushParagraph();
  while (out.length > 0 && out[out.length - 1] === '') out.pop();
  return out.join('\n');
}

function parseFrontmatterBlock(raw) {
  const normalized = normalizeNewlines(raw);
  if (!normalized.startsWith('---\n')) {
    throw new Error('Missing opening YAML frontmatter delimiter (---).');
  }
  const closingMatch = /\n---(?:\n|$)/.exec(normalized.slice(3));
  if (!closingMatch) {
    throw new Error('Missing closing YAML frontmatter delimiter (---).');
  }
  const yamlEnd = 3 + closingMatch.index;
  const yamlText = normalized.slice(4, yamlEnd);
  const body = normalized.slice(yamlEnd + closingMatch[0].length);
  const lines = yamlText.split('\n');
  const map = {};
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim() || /^\s*#/.test(line)) {
      i += 1;
      continue;
    }
    const keyMatch = /^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*)$/.exec(line);
    if (!keyMatch) throw new Error(`Invalid frontmatter line ${i + 1}: ${line}`);
    const key = keyMatch[1];
    const rest = keyMatch[2].trim();
    i += 1;

    const blockMatch = /^([|>])([+-])?(\d+)?(?:\s+#.*)?$/.exec(rest);
    if (blockMatch) {
      const style = blockMatch[1];
      const explicitIndent = blockMatch[3] ? Number(blockMatch[3]) : null;
      const rawBlockLines = [];
      let detectedIndent = explicitIndent;
      while (i < lines.length) {
        const nextLine = lines[i];
        if (nextLine.trim() === '') {
          rawBlockLines.push('');
          i += 1;
          continue;
        }
        const leadingSpaces = /^(\s*)/.exec(nextLine)[1].length;
        if (leadingSpaces === 0) break;
        if (detectedIndent === null) detectedIndent = leadingSpaces;
        if (leadingSpaces < detectedIndent) break;
        rawBlockLines.push(nextLine.slice(detectedIndent));
        i += 1;
      }
      while (rawBlockLines.length > 0 && rawBlockLines[rawBlockLines.length - 1] === '') {
        rawBlockLines.pop();
      }
      map[key] = style === '|' ? rawBlockLines.join('\n') : foldBlockLines(rawBlockLines);
      continue;
    }

    if (rest.startsWith('[')) {
      let combined = rest;
      while (!combined.endsWith(']') && i < lines.length) {
        combined += ` ${lines[i].trim()}`;
        i += 1;
      }
      map[key] = parseInlineYamlArray(combined);
      continue;
    }

    if (rest === '') {
      const items = [];
      const continuation = [];
      while (i < lines.length) {
        const nextLine = lines[i];
        if (!nextLine.trim() || /^\s*#/.test(nextLine)) {
          i += 1;
          continue;
        }
        const listMatch = /^\s+-\s+(.*)$/.exec(nextLine);
        if (listMatch) {
          items.push(unquoteYamlString(listMatch[1]));
          i += 1;
          continue;
        }
        if (/^\s+\S/.test(nextLine) && items.length === 0) {
          continuation.push(nextLine.trim());
          i += 1;
          continue;
        }
        break;
      }
      map[key] = items.length > 0 ? items : unquoteYamlString(continuation.join(' '));
      continue;
    }

    if (
      (rest.startsWith('"') && !hasUnescapedClosingDoubleQuote(rest)) ||
      (rest.startsWith("'") && (rest.length < 2 || !rest.endsWith("'")))
    ) {
      const quoteChar = rest[0];
      let combined = rest;
      while (i < lines.length) {
        const nextTrimmed = lines[i].trim();
        combined += ` ${nextTrimmed}`;
        i += 1;
        if (
          quoteChar === '"' ? hasUnescapedClosingDoubleQuote(combined) : nextTrimmed.endsWith("'")
        ) {
          break;
        }
      }
      map[key] = unquoteYamlString(combined);
      continue;
    }

    if (!rest.startsWith('"') && !rest.startsWith("'")) {
      const parts = [rest];
      while (i < lines.length) {
        const nextLine = lines[i];
        if (!nextLine.trim() || !/^\s+/.test(nextLine)) break;
        parts.push(nextLine.trim());
        i += 1;
      }
      map[key] = unquoteYamlString(parts.join(' '));
    } else {
      map[key] = unquoteYamlString(rest);
    }
  }

  return { map, body };
}

function isValidIsoDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

function splitTableRow(line) {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);

  const cells = [];
  let current = '';
  let backtickTicks = 0;

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === '`') {
      let run = 1;
      while (trimmed[i + run] === '`') run += 1;
      if (backtickTicks === 0) backtickTicks = run;
      else if (backtickTicks === run) backtickTicks = 0;
      current += '`'.repeat(run);
      i += run - 1;
      continue;
    }
    if (backtickTicks === 0 && ch === '\\' && trimmed[i + 1] === '|') {
      current += '|';
      i += 1;
      continue;
    }
    if (backtickTicks === 0 && ch === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function isTableSeparatorRow(line) {
  const trimmed = line.trim();
  if (!trimmed.includes('-') || !trimmed.includes('|')) return false;
  const hasEdgePipes = trimmed.startsWith('|') || trimmed.endsWith('|');
  const stripped = trimmed.replace(/^\|/, '').replace(/\|$/, '');
  const parts = stripped.split('|');
  if (parts.length === 0 || (!hasEdgePipes && parts.length < 2)) return false;
  return parts.every((part) => /^\s*:?-{1,}:?\s*$/.test(part));
}

function stripInlineCode(line) {
  let out = '';
  let i = 0;
  while (i < line.length) {
    if (line[i] === '`') {
      let run = 1;
      while (line[i + run] === '`') run += 1;
      const closer = line.indexOf('`'.repeat(run), i + run);
      if (closer !== -1) {
        i = closer + run;
        continue;
      }
    }
    out += line[i];
    i += 1;
  }
  return out;
}

async function loadRepoMetadata(rootDir) {
  const operations = [];
  const routeFeaturesPath = resolve(rootDir, 'packages/contracts/src/route-features.ts');
  if (existsSync(routeFeaturesPath)) {
    const source = await readFile(routeFeaturesPath, 'utf8');
    const opBlock = /export const operationOrder[^=]*=\s*\[([\s\S]*?)\];/.exec(source);
    if (opBlock) {
      for (const match of opBlock[1].matchAll(/'([a-z0-9-]+)'/g)) {
        operations.push(match[1]);
      }
    }
  }
  if (operations.length === 0) {
    operations.push(
      'text-to-image',
      'image-edit',
      'image-upscale',
      'background-remove',
      'text-to-video',
      'image-to-video',
      'reference-to-video',
      'video-edit',
      'video-extend',
      'text-to-audio',
      'text-to-speech',
      'voice-cloning',
      'voice-design',
      'image-to-audio',
      'video-dubbing',
      'video-translation',
      'audio-separation',
      'text-to-dialogue',
    );
  }

  const catalogRoutes = new Set();
  const seriesCandidates = [
    resolve(rootDir, 'packages/catalog/src/series-meta.ts'),
    resolve(rootDir, 'packages/catalog/src/series.ts'),
  ];
  for (const seriesPath of seriesCandidates) {
    if (!existsSync(seriesPath)) continue;
    const source = await readFile(seriesPath, 'utf8');
    const providersBlock = /export const modelProviders[\s\S]*?=\s*\[([\s\S]*?)\n\];/.exec(source);
    if (providersBlock) {
      for (const match of providersBlock[1].matchAll(/\bid:\s*'([a-z0-9-]+)'/g)) {
        catalogRoutes.add(`/${match[1]}`);
      }
    }
    const seriesBlock = /const rawModelSeries[\s\S]*?=\s*\[([\s\S]*?)\n\];/.exec(source);
    if (seriesBlock) {
      for (const match of seriesBlock[1].matchAll(/\bid:\s*'([a-z0-9.-]+\/[a-z0-9.-]+)'/g)) {
        catalogRoutes.add(`/${match[1]}`);
      }
      for (const match of seriesBlock[1].matchAll(/'([a-z0-9.-]+\/[a-z0-9.-]+)'/g)) {
        catalogRoutes.add(`/${match[1]}`);
      }
    }
  }
  const previewSeriesPath = resolve(rootDir, 'packages/catalog/src/preview-models.ts');
  if (existsSync(previewSeriesPath)) {
    const previewSource = await readFile(previewSeriesPath, 'utf8');
    const previewBlock = /const rawPreviewModelSeries[\s\S]*?=\s*\[([\s\S]*?)\n\];/.exec(
      previewSource,
    );
    if (previewBlock) {
      for (const match of previewBlock[1].matchAll(/\bid:\s*'([a-z0-9.-]+\/[a-z0-9.-]+)'/g)) {
        catalogRoutes.add(`/${match[1]}`);
      }
    }
  }

  const clientRoutes = new Set();
  const clientCandidates = [
    resolve(rootDir, 'apps/web/app/docs/clients/clients.ts'),
    resolve(rootDir, 'apps/web/app/agents/clients.ts'),
  ];
  for (const candidate of clientCandidates) {
    if (existsSync(candidate)) {
      const source = await readFile(candidate, 'utf8');
      for (const match of source.matchAll(/\bslug:\s*'([a-z0-9-]+)'/g)) {
        clientRoutes.add(`/docs/clients/${match[1]}`);
      }
      break;
    }
  }

  return {
    operations,
    operationSet: new Set(operations),
    catalogRoutes,
    clientRoutes,
  };
}

function stripTrailingSlashes(value) {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) end -= 1;
  return value.slice(0, end);
}

function isValidInternalRoute(rawHref, scannedDocPaths, metadata) {
  let target = rawHref.trim();
  if (!target || target.startsWith('#') || target.startsWith('mailto:')) return true;

  if (target.startsWith('{{ORIGIN}}')) {
    target = target.slice('{{ORIGIN}}'.length) || '/';
  } else if (/^https?:\/\//i.test(target)) {
    const rawUrl = target.split(/\s+/)[0];
    try {
      const parsed = new URL(rawUrl);
      if (parsed.origin !== 'https://opengen.dev') return true;
      target = parsed.pathname || '/';
    } catch {
      return true;
    }
  } else if (!target.startsWith('/')) {
    return true;
  }

  // Strip optional Markdown link title after whitespace
  target = target.split(/\s+/)[0];
  // Strip fragment & query
  target = target.split('#')[0].split('?')[0] || '/';
  if (target.length > 1) target = stripTrailingSlashes(target) || '/';

  // Reject retired paths explicitly
  if (RETIRED_API_PATH_PATTERN.test(target)) {
    RETIRED_API_PATH_PATTERN.lastIndex = 0;
    return false;
  }
  RETIRED_API_PATH_PATTERN.lastIndex = 0;

  if (target === '/agents' || target.startsWith('/agents/')) return false;
  if (target === '/guides' || target.startsWith('/guides/')) return false;

  if (KNOWN_STATIC_ROUTES.has(target)) return true;
  if (scannedDocPaths.has(target)) return true;
  if (metadata.clientRoutes.has(target)) return true;
  if (metadata.catalogRoutes.has(target)) return true;

  // Support .md twin links for valid routes
  if (target.endsWith('.md')) {
    const base = target.slice(0, -3) || '/';
    if (
      base === '/docs' ||
      base === '/docs/api' ||
      base === '/docs/clients' ||
      base === '/about' ||
      base === '/contact' ||
      scannedDocPaths.has(base) ||
      metadata.clientRoutes.has(base) ||
      metadata.catalogRoutes.has(base)
    ) {
      return true;
    }
  }

  // Allow published MCP Skills Playground, Markdown twins & raw agent skill routes
  if (
    target === '/skills' ||
    target === '/skills.md' ||
    /^\/skills\/[a-z0-9-]+(?:\.md|\/SKILL\.md)?$/.test(target)
  ) {
    return true;
  }

  // Allow documented public API paths (including template placeholders like /v1/models/{provider}/{model})
  if (target.startsWith('/v1/')) return true;

  return false;
}

function validateMarkdownBody(filePath, body, schemaType, scannedDocPaths, metadata, errors) {
  const lines = normalizeNewlines(body).split('\n');
  let activeFence = null;
  let currentHeading = '';
  let faqH2Count = 0;
  let faqHasAnswer = false;
  let sawFaqH2 = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const lineNum = i + 1;

    if (activeFence) {
      const closeMatch = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (
        closeMatch &&
        closeMatch[1][0] === activeFence.char &&
        closeMatch[1].length >= activeFence.length
      ) {
        activeFence = null;
      } else {
        const inMigration =
          MIGRATION_CONTEXT_PATTERN.test(currentHeading) ||
          MIGRATION_CONTEXT_PATTERN.test(line) ||
          (i > 0 && MIGRATION_CONTEXT_PATTERN.test(lines[i - 1]));
        if (!inMigration) {
          RETIRED_API_PATH_PATTERN.lastIndex = 0;
          const retired = RETIRED_API_PATH_PATTERN.exec(line);
          if (retired) {
            errors.push(
              `${filePath}:${lineNum}: retired API path "${retired[0]}" inside code block outside migration note.`,
            );
          }
        }
      }
      continue;
    }

    const fenceOpen = /^ {0,3}(`{3,}|~{3,})([^\n]*)$/.exec(line);
    if (fenceOpen) {
      const fence = fenceOpen[1];
      const info = fenceOpen[2].trim();
      if (!(fence[0] === '`' && info.includes('`'))) {
        activeFence = { char: fence[0], length: fence.length, lineNum };
        continue;
      }
    }

    const headingMatch = /^ {0,3}(#{2,4})\s+(.+?)\s*#*\s*$/.exec(line);
    if (headingMatch) {
      currentHeading = headingMatch[2].trim();
      if (headingMatch[1].length === 2) {
        if (sawFaqH2 && !faqHasAnswer && schemaType === 'FAQPage') {
          errors.push(
            `${filePath}:${lineNum}: FAQPage heading before line ${lineNum} has no answer text.`,
          );
        }
        faqH2Count += 1;
        sawFaqH2 = true;
        faqHasAnswer = false;
      }
    } else if (sawFaqH2 && line.trim()) {
      faqHasAnswer = true;
    }

    // Validate GFM table column counts when a table starts
    if (line.includes('|') && i + 1 < lines.length && isTableSeparatorRow(lines[i + 1])) {
      const headers = splitTableRow(line);
      const sepCols = splitTableRow(lines[i + 1]);
      if (headers.length === 0 || headers.some((h) => !h)) {
        errors.push(`${filePath}:${lineNum}: GFM table contains empty header cell.`);
      }
      if (headers.length !== sepCols.length) {
        errors.push(
          `${filePath}:${lineNum}: GFM table header has ${headers.length} columns but separator has ${sepCols.length}.`,
        );
      }
      let rowIdx = i + 2;
      while (rowIdx < lines.length && lines[rowIdx].trim() && lines[rowIdx].includes('|')) {
        if (/^ {0,3}(?:#{2,4}\s|>|`{3,}|~{3,})/.test(lines[rowIdx])) break;
        const rowCols = splitTableRow(lines[rowIdx]);
        if (rowCols.length !== headers.length) {
          errors.push(
            `${filePath}:${rowIdx + 1}: GFM table row has ${rowCols.length} columns; expected ${headers.length}.`,
          );
        }
        rowIdx += 1;
      }
    }

    // Retired API paths & legacy web paths outside explicit migration notes
    const inMigration =
      MIGRATION_CONTEXT_PATTERN.test(currentHeading) ||
      MIGRATION_CONTEXT_PATTERN.test(line) ||
      (i > 0 && MIGRATION_CONTEXT_PATTERN.test(lines[i - 1]));

    if (!inMigration) {
      RETIRED_API_PATH_PATTERN.lastIndex = 0;
      const retiredApi = RETIRED_API_PATH_PATTERN.exec(line);
      if (retiredApi) {
        errors.push(
          `${filePath}:${lineNum}: retired API path "${retiredApi[0]}" outside explicit migration note.`,
        );
      }

      LEGACY_WEB_LINK_PATTERN.lastIndex = 0;
      const legacyWeb = LEGACY_WEB_LINK_PATTERN.exec(line);
      if (legacyWeb) {
        errors.push(
          `${filePath}:${lineNum}: legacy web path "${legacyWeb[0]}" outside explicit migration note (use /docs/clients or /docs/guides/...).`,
        );
      }
    }

    // Validate Markdown links outside inline code spans
    const linkScanLine = stripInlineCode(line);
    const linkPattern = /(?<!!)\[[^\]]*\]\(([^)]+)\)/g;
    let linkMatch;
    while ((linkMatch = linkPattern.exec(linkScanLine)) !== null) {
      const href = linkMatch[1].trim();
      if (!inMigration && !isValidInternalRoute(href, scannedDocPaths, metadata)) {
        errors.push(`${filePath}:${lineNum}: broken or unrecognized internal link "${href}".`);
      }
    }
  }

  if (activeFence) {
    errors.push(
      `${filePath}:${activeFence.lineNum}: unclosed code fence (${activeFence.char.repeat(activeFence.length)}).`,
    );
  }
  if (schemaType === 'FAQPage') {
    if (faqH2Count === 0) {
      errors.push(`${filePath}: FAQPage must include at least one "## <Question>" section.`);
    } else if (sawFaqH2 && !faqHasAnswer) {
      errors.push(`${filePath}: final FAQPage heading has no answer text.`);
    }
  }
}

async function listMarkdownFiles(dirPath, relativePrefix) {
  if (!existsSync(dirPath)) return [];
  const entries = await readdir(dirPath, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map((entry) => ({
      absolutePath: resolve(dirPath, entry.name),
      relativePath: `${relativePrefix}/${entry.name}`,
      fileSlug: basename(entry.name, '.md'),
    }))
    .sort((a, b) => a.relativePath.localeCompare(b.relativePath));
}

export async function collectAndValidateDocs({
  rootDir = defaultRoot,
  requireContent = false,
} = {}) {
  const docsDir = resolve(rootDir, 'packages/docs/content/docs');
  const guidesDir = resolve(rootDir, 'packages/docs/content/guides');
  const [docFiles, guideFiles, metadata] = await Promise.all([
    listMarkdownFiles(docsDir, 'packages/docs/content/docs'),
    listMarkdownFiles(guidesDir, 'packages/docs/content/guides'),
    loadRepoMetadata(rootDir),
  ]);

  const allFiles = [
    ...docFiles.map((file) => ({ ...file, kind: 'doc' })),
    ...guideFiles.map((file) => ({ ...file, kind: 'guide' })),
  ];

  const errors = [];
  if (allFiles.length === 0) {
    if (requireContent) {
      errors.push('No documentation markdown files found under packages/docs/content/.');
    }
    return { entries: [], errors };
  }

  const parsedEntries = [];
  const seenPaths = new Set();
  const seenSlugs = new Set();
  const scannedDocPaths = new Set();
  const coveredOperations = new Map();

  for (const file of allFiles) {
    const raw = normalizeNewlines(await readFile(file.absolutePath, 'utf8'));
    let parsed;
    try {
      parsed = parseFrontmatterBlock(raw);
    } catch (error) {
      errors.push(`${file.relativePath}: ${error.message}`);
      continue;
    }

    const { map, body } = parsed;
    const str = (field) => (typeof map[field] === 'string' ? map[field].trim() : '');

    const slug = str('slug');
    const docPath = str('path');
    const section = str('section');
    const orderRaw = str('order');
    const title = str('title');
    const h1 = str('h1');
    const description = str('description');
    const summary = str('summary');
    const agentPrompt = str('agentPrompt');
    const schemaType = str('schemaType');
    const reviewedAt = str('reviewedAt');
    const mcpTopic = str('mcpTopic');
    const hasSupportedOperation = Object.prototype.hasOwnProperty.call(map, 'supportedOperation');
    const supportedOperation =
      hasSupportedOperation && typeof map.supportedOperation === 'string'
        ? map.supportedOperation.trim()
        : '';

    if (slug !== file.fileSlug) {
      errors.push(
        `${file.relativePath}: frontmatter slug "${slug}" must match filename "${file.fileSlug}".`,
      );
    }
    const expectedPath =
      file.kind === 'guide' ? `/docs/guides/${file.fileSlug}` : `/docs/${file.fileSlug}`;
    if (docPath !== expectedPath) {
      errors.push(
        `${file.relativePath}: frontmatter path "${docPath}" must equal "${expectedPath}".`,
      );
    }

    if (file.kind === 'guide') {
      if (section !== 'guides') {
        errors.push(`${file.relativePath}: guide section must be "guides" (got "${section}").`);
      }
    } else if (!DOC_PAGE_SECTIONS.has(section)) {
      errors.push(
        `${file.relativePath}: doc section must be one of getting-started, concepts, reference (got "${section}").`,
      );
    }
    if (!DOC_SECTIONS.has(section)) {
      errors.push(`${file.relativePath}: invalid section "${section}".`);
    }

    const order = /^\d+$/.test(orderRaw) ? Number(orderRaw) : Number.NaN;
    if (!Number.isSafeInteger(order)) {
      errors.push(`${file.relativePath}: frontmatter order must be a non-negative integer.`);
    }

    if (title.length < 25 || title.length > 75) {
      errors.push(
        `${file.relativePath}: frontmatter title length (${title.length}) must be 25–75 chars.`,
      );
    }
    if (!h1) {
      errors.push(`${file.relativePath}: frontmatter h1 must not be empty.`);
    }
    if (description.length < 90 || description.length > 170) {
      errors.push(
        `${file.relativePath}: frontmatter description length (${description.length}) must be 90–170 chars.`,
      );
    }
    if (!summary) {
      errors.push(`${file.relativePath}: frontmatter summary must not be empty.`);
    }
    if (!agentPrompt) {
      errors.push(`${file.relativePath}: frontmatter agentPrompt must not be empty.`);
    }
    if (!Array.isArray(map.keywords) || map.keywords.length === 0) {
      errors.push(`${file.relativePath}: frontmatter keywords must be a non-empty YAML array.`);
    }
    if (!DOC_SCHEMA_TYPES.has(schemaType)) {
      errors.push(`${file.relativePath}: invalid schemaType "${schemaType}".`);
    }
    if (!isValidIsoDate(reviewedAt)) {
      errors.push(
        `${file.relativePath}: reviewedAt must be a valid YYYY-MM-DD date (got "${reviewedAt}").`,
      );
    }
    if (!DOC_TOPICS.has(mcpTopic)) {
      errors.push(`${file.relativePath}: invalid mcpTopic "${mcpTopic}".`);
    }
    if (map.mcpTopics !== undefined) {
      if (!Array.isArray(map.mcpTopics) || map.mcpTopics.length === 0) {
        errors.push(`${file.relativePath}: frontmatter mcpTopics must be a non-empty YAML array.`);
      } else {
        for (const extraTopic of map.mcpTopics) {
          const normalizedTopic = String(extraTopic).trim();
          if (!DOC_TOPICS.has(normalizedTopic)) {
            errors.push(`${file.relativePath}: invalid mcpTopics entry "${normalizedTopic}".`);
          }
        }
      }
    }
    if (hasSupportedOperation) {
      const canonicalGuidePath = `/docs/guides/${supportedOperation}`;
      if (typeof map.supportedOperation !== 'string' || !supportedOperation) {
        errors.push(
          `${file.relativePath}: frontmatter supportedOperation must be a non-empty string when present.`,
        );
      } else if (!metadata.operationSet.has(supportedOperation)) {
        errors.push(`${file.relativePath}: invalid supportedOperation "${supportedOperation}".`);
      } else if (
        docPath !== canonicalGuidePath ||
        section !== 'guides' ||
        slug !== supportedOperation
      ) {
        errors.push(
          `${file.relativePath}: supportedOperation "${supportedOperation}" must only be declared on its canonical guide page "${canonicalGuidePath}" (found section "${section}", slug "${slug}", path "${docPath}").`,
        );
      } else if (coveredOperations.has(supportedOperation)) {
        errors.push(
          `${file.relativePath}: duplicate supportedOperation "${supportedOperation}" (already declared in ${coveredOperations.get(supportedOperation).filePath}).`,
        );
      } else {
        coveredOperations.set(supportedOperation, { filePath: file.relativePath, docPath });
      }
    }

    if (docPath) {
      if (seenPaths.has(docPath)) {
        errors.push(`${file.relativePath}: duplicate frontmatter path "${docPath}".`);
      }
      seenPaths.add(docPath);
      scannedDocPaths.add(docPath);
    }
    if (slug) {
      if (seenSlugs.has(slug)) {
        errors.push(`${file.relativePath}: duplicate frontmatter slug "${slug}".`);
      }
      seenSlugs.add(slug);
    }

    // Check frontmatter summary & agentPrompt for retired API paths (unless migration note)
    for (const [fieldName, fieldVal] of [
      ['summary', summary],
      ['agentPrompt', agentPrompt],
    ]) {
      if (!MIGRATION_CONTEXT_PATTERN.test(fieldVal)) {
        RETIRED_API_PATH_PATTERN.lastIndex = 0;
        const retired = RETIRED_API_PATH_PATTERN.exec(fieldVal);
        if (retired) {
          errors.push(
            `${file.relativePath}: frontmatter ${fieldName} references retired API path "${retired[0]}".`,
          );
        }
        LEGACY_WEB_LINK_PATTERN.lastIndex = 0;
        const legacy = LEGACY_WEB_LINK_PATTERN.exec(fieldVal);
        if (legacy) {
          errors.push(
            `${file.relativePath}: frontmatter ${fieldName} references legacy web path "${legacy[0]}".`,
          );
        }
      }
    }

    parsedEntries.push({
      filePath: file.relativePath,
      raw,
      body,
      section,
      order: Number.isSafeInteger(order) ? order : 9999,
      slug,
      schemaType,
    });
  }

  for (const entry of parsedEntries) {
    validateMarkdownBody(
      entry.filePath,
      entry.body,
      entry.schemaType,
      scannedDocPaths,
      metadata,
      errors,
    );
  }

  // Enforce 100% coverage of generationOperations at their canonical /docs/guides/<operation> paths
  for (const operation of metadata.operations) {
    const expectedPath = `/docs/guides/${operation}`;
    const covered = coveredOperations.get(operation);
    if (!covered) {
      errors.push(
        `Missing operation guide for "${operation}" (expected packages/docs/content/guides/${operation}.md at "${expectedPath}" with supportedOperation: ${operation}).`,
      );
    } else if (covered.docPath !== expectedPath || !scannedDocPaths.has(expectedPath)) {
      errors.push(
        `Operation "${operation}" guide must declare path "${expectedPath}" (found "${covered.docPath}" in ${covered.filePath}).`,
      );
    }
  }

  parsedEntries.sort(
    (a, b) =>
      (SECTION_ORDER[a.section] ?? 99) - (SECTION_ORDER[b.section] ?? 99) ||
      a.order - b.order ||
      a.slug.localeCompare(b.slug),
  );

  return {
    entries: parsedEntries.map(({ filePath, raw }) => ({ filePath, raw })),
    errors,
  };
}

export async function formatGeneratedDocsModule(entries) {
  const source = [
    '// GENERATED by scripts/build-docs.mjs from packages/docs/content/**/*.md.',
    '// Do not edit manually; run `npm run docs:build` after updating markdown sources.',
    '',
    'export interface RawDocSource {',
    '  readonly filePath: string;',
    '  readonly raw: string;',
    '}',
    '',
    `export const RAW_DOC_SOURCES: readonly RawDocSource[] = ${JSON.stringify(entries, null, 2)};`,
    '',
  ].join('\n');

  return prettier.format(source, {
    parser: 'typescript',
    singleQuote: true,
    printWidth: 100,
    trailingComma: 'all',
    proseWrap: 'preserve',
  });
}

export async function buildDocs({
  rootDir = defaultRoot,
  check = false,
  requireContent = false,
} = {}) {
  const { entries, errors } = await collectAndValidateDocs({ rootDir, requireContent });
  if (errors.length > 0) {
    throw new Error(
      `Docs validation failed (${errors.length} issue${errors.length === 1 ? '' : 's'}):\n- ${errors.join('\n- ')}`,
    );
  }

  const expected = await formatGeneratedDocsModule(entries);
  const target = resolve(rootDir, 'packages/docs/src/generated.ts');

  if (check) {
    let actual;
    try {
      actual = await readFile(target, 'utf8');
    } catch {
      /* missing target */
    }
    if (actual !== expected) {
      throw new Error(
        'Generated docs bundle is stale: packages/docs/src/generated.ts. Run `npm run docs:build`.',
      );
    }
  } else {
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, expected, 'utf8');
  }

  return { count: entries.length, target };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const args = process.argv.slice(2);
    const allowed = new Set(['--check', '--require-content']);
    if (args.some((arg) => !allowed.has(arg))) {
      throw new Error('Use: node scripts/build-docs.mjs [--check] [--require-content]');
    }
    const check = args.includes('--check');
    const requireContent = args.includes('--require-content');
    const { count } = await buildDocs({ check, requireContent });
    console.log(
      check
        ? `Generated docs bundle is current (${count} source file${count === 1 ? '' : 's'}).`
        : `Generated packages/docs/src/generated.ts (${count} source file${count === 1 ? '' : 's'}).`,
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
