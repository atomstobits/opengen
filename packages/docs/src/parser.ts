import { operationOrder, type Operation } from '@media-router/contracts';
import {
  DOC_SCHEMA_TYPES,
  DOC_SECTIONS,
  DOC_TOPICS,
  type CodeTabItem,
  type DocBlock,
  type DocCalloutKind,
  type DocFrontmatter,
  type DocHeading,
  type DocPage,
  type DocSchemaType,
  type DocSection,
  type FaqItem,
  type McpDocTopic,
} from './schema';

const VALID_SECTIONS = new Set<string>(DOC_SECTIONS);
const VALID_SCHEMA_TYPES = new Set<string>(DOC_SCHEMA_TYPES);
const VALID_TOPICS = new Set<string>(DOC_TOPICS);
const VALID_OPERATIONS = new Set<string>(operationOrder);

const CALLOUT_TITLES: Record<DocCalloutKind, string> = {
  note: 'Note',
  important: 'Important',
  warning: 'Warning',
  tip: 'Tip',
};

function normalizeNewlines(raw: string): string {
  return raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function unquoteYamlString(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    const inner = trimmed.slice(1, -1);
    let out = '';
    for (let i = 0; i < inner.length; i += 1) {
      const ch = inner[i]!;
      if (ch === '\\' && i + 1 < inner.length) {
        const next = inner[i + 1]!;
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

function parseInlineYamlArray(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('[') || !trimmed.endsWith(']')) {
    throw new Error(`Invalid inline YAML array: ${raw}`);
  }
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return [];
  const items: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i]!;
    if (quote === '"') {
      current += ch;
      if (ch === '\\' && i + 1 < inner.length) {
        current += inner[i + 1]!;
        i += 1;
      } else if (ch === '"') {
        quote = null;
      }
      continue;
    }
    if (quote === "'") {
      current += ch;
      if (ch === "'" && inner[i + 1] === "'") {
        current += inner[i + 1]!;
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
  if (quote !== null) {
    throw new Error(`Unterminated quoted item in YAML array: ${raw}`);
  }
  const trailing = unquoteYamlString(current);
  if (trailing.length > 0) items.push(trailing);
  return items;
}

function foldBlockLines(lines: readonly string[]): string {
  const out: string[] = [];
  let paragraph: string[] = [];
  const flushParagraph = () => {
    if (paragraph.length > 0) {
      out.push(paragraph.join(' '));
      paragraph = [];
    }
  };
  for (const line of lines) {
    if (line.trim() === '') {
      flushParagraph();
      if (out.length > 0 && out[out.length - 1] !== '') {
        out.push('');
      }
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

function hasUnescapedClosingDoubleQuote(text: string): boolean {
  if (text.length < 2 || !text.endsWith('"')) return false;
  let backslashes = 0;
  for (let idx = text.length - 2; idx >= 0 && text[idx] === '\\'; idx -= 1) {
    backslashes += 1;
  }
  return backslashes % 2 === 0;
}

function parseSimpleYamlMap(yamlText: string): Record<string, string | string[]> {
  const lines = yamlText.split('\n');
  const data: Record<string, string | string[]> = {};
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim() || /^\s*#/.test(line)) {
      i += 1;
      continue;
    }
    const keyMatch = /^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*)$/.exec(line);
    if (!keyMatch) {
      throw new Error(`Invalid frontmatter line ${i + 1}: ${line}`);
    }
    const key = keyMatch[1]!;
    const rest = keyMatch[2]!.trim();
    i += 1;

    // Literal (|) or folded (>) multiline block scalar
    const blockMatch = /^([|>])([+-])?(\d+)?(?:\s+#.*)?$/.exec(rest);
    if (blockMatch) {
      const style = blockMatch[1]!;
      const explicitIndent = blockMatch[3] ? Number(blockMatch[3]) : null;
      const rawBlockLines: string[] = [];
      let detectedIndent: number | null = explicitIndent;

      while (i < lines.length) {
        const nextLine = lines[i]!;
        if (nextLine.trim() === '') {
          rawBlockLines.push('');
          i += 1;
          continue;
        }
        const leadingSpaces = /^(\s*)/.exec(nextLine)![1]!.length;
        if (leadingSpaces === 0) break;
        if (detectedIndent === null) detectedIndent = leadingSpaces;
        if (leadingSpaces < detectedIndent) break;
        rawBlockLines.push(nextLine.slice(detectedIndent));
        i += 1;
      }

      while (rawBlockLines.length > 0 && rawBlockLines[rawBlockLines.length - 1] === '') {
        rawBlockLines.pop();
      }
      data[key] = style === '|' ? rawBlockLines.join('\n') : foldBlockLines(rawBlockLines);
      continue;
    }

    // Inline or multi-line [...] array
    if (rest.startsWith('[')) {
      let combined = rest;
      while (!combined.endsWith(']') && i < lines.length) {
        combined += ` ${lines[i]!.trim()}`;
        i += 1;
      }
      data[key] = parseInlineYamlArray(combined);
      continue;
    }

    // Empty value followed by block array (- item) or indented scalar
    if (rest === '') {
      const items: string[] = [];
      const continuation: string[] = [];
      while (i < lines.length) {
        const nextLine = lines[i]!;
        if (!nextLine.trim() || /^\s*#/.test(nextLine)) {
          i += 1;
          continue;
        }
        const listMatch = /^\s+-\s+(.*)$/.exec(nextLine);
        if (listMatch) {
          items.push(unquoteYamlString(listMatch[1]!));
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
      data[key] = items.length > 0 ? items : unquoteYamlString(continuation.join(' '));
      continue;
    }

    // Quoted multi-line scalar
    if (
      (rest.startsWith('"') && !hasUnescapedClosingDoubleQuote(rest)) ||
      (rest.startsWith("'") && (rest.length < 2 || !rest.endsWith("'")))
    ) {
      const quoteChar = rest[0]!;
      let combined = rest;
      while (i < lines.length) {
        const nextTrimmed = lines[i]!.trim();
        combined += ` ${nextTrimmed}`;
        i += 1;
        if (
          quoteChar === '"' ? hasUnescapedClosingDoubleQuote(combined) : nextTrimmed.endsWith("'")
        ) {
          break;
        }
      }
      data[key] = unquoteYamlString(combined);
      continue;
    }

    // Single-line scalar (plus optional Prettier-wrapped indented continuation lines)
    if (!rest.startsWith('"') && !rest.startsWith("'")) {
      const parts = [rest];
      while (i < lines.length) {
        const nextLine = lines[i]!;
        if (!nextLine.trim() || !/^\s+/.test(nextLine)) break;
        parts.push(nextLine.trim());
        i += 1;
      }
      data[key] = unquoteYamlString(parts.join(' '));
    } else {
      data[key] = unquoteYamlString(rest);
    }
  }

  return data;
}

function requireString(
  map: Record<string, string | string[]>,
  field: string,
  allowEmpty = false,
): string {
  const value = map[field];
  if (typeof value !== 'string') {
    throw new Error(`Frontmatter field "${field}" must be a string.`);
  }
  const trimmed = value.trim();
  if (!allowEmpty && !trimmed) {
    throw new Error(`Frontmatter field "${field}" must not be empty.`);
  }
  return trimmed;
}

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}

export function parseFrontmatter(raw: string): { frontmatter: DocFrontmatter; body: string } {
  const normalized = normalizeNewlines(raw);
  if (!normalized.startsWith('---\n')) {
    throw new Error('Markdown document must start with YAML frontmatter delimited by ---.');
  }
  const closingMatch = /\n---(?:\n|$)/.exec(normalized.slice(3));
  if (!closingMatch) {
    throw new Error('Unterminated YAML frontmatter: missing closing --- delimiter.');
  }
  const yamlEnd = 3 + closingMatch.index;
  const yamlText = normalized.slice(4, yamlEnd);
  const body = normalized.slice(yamlEnd + closingMatch[0].length);
  const map = parseSimpleYamlMap(yamlText);

  const slug = requireString(map, 'slug');
  const path = requireString(map, 'path');
  if (!path.startsWith('/')) {
    throw new Error(`Frontmatter "path" must start with "/": ${path}`);
  }

  const sectionRaw = requireString(map, 'section');
  if (!VALID_SECTIONS.has(sectionRaw)) {
    throw new Error(
      `Invalid frontmatter "section" "${sectionRaw}". Expected one of: ${DOC_SECTIONS.join(', ')}.`,
    );
  }
  const section = sectionRaw as DocSection;

  const orderRaw = requireString(map, 'order');
  if (!/^-?\d+$/.test(orderRaw)) {
    throw new Error(`Frontmatter "order" must be an integer: ${orderRaw}`);
  }
  const order = Number(orderRaw);
  if (!Number.isSafeInteger(order)) {
    throw new Error(`Frontmatter "order" is out of range: ${orderRaw}`);
  }

  const title = requireString(map, 'title');
  const h1 = requireString(map, 'h1');
  const description = requireString(map, 'description');
  const summary = requireString(map, 'summary');
  const agentPrompt = requireString(map, 'agentPrompt');

  const keywordsRaw = map.keywords;
  if (!Array.isArray(keywordsRaw)) {
    throw new Error('Frontmatter field "keywords" must be a YAML string array.');
  }
  const keywords = keywordsRaw.map((item) => item.trim()).filter(Boolean);

  const schemaTypeRaw = requireString(map, 'schemaType');
  if (!VALID_SCHEMA_TYPES.has(schemaTypeRaw)) {
    throw new Error(
      `Invalid frontmatter "schemaType" "${schemaTypeRaw}". Expected one of: ${DOC_SCHEMA_TYPES.join(', ')}.`,
    );
  }
  const schemaType = schemaTypeRaw as DocSchemaType;

  const reviewedAt = requireString(map, 'reviewedAt');
  if (!isValidIsoDate(reviewedAt)) {
    throw new Error(`Frontmatter "reviewedAt" must be a valid YYYY-MM-DD date: ${reviewedAt}`);
  }

  const mcpTopicRaw = requireString(map, 'mcpTopic');
  if (!VALID_TOPICS.has(mcpTopicRaw)) {
    throw new Error(
      `Invalid frontmatter "mcpTopic" "${mcpTopicRaw}". Expected one of: ${DOC_TOPICS.join(', ')}.`,
    );
  }
  const mcpTopic = mcpTopicRaw as McpDocTopic;

  let mcpTopics: McpDocTopic[] | undefined;
  if (map.mcpTopics !== undefined) {
    if (!Array.isArray(map.mcpTopics)) {
      throw new Error('Frontmatter field "mcpTopics" must be a YAML string array.');
    }
    const parsedTopics: McpDocTopic[] = [];
    for (const rawTopic of map.mcpTopics) {
      const candidate = rawTopic.trim();
      if (!candidate) continue;
      if (!VALID_TOPICS.has(candidate)) {
        throw new Error(
          `Invalid frontmatter "mcpTopics" entry "${candidate}". Expected one of: ${DOC_TOPICS.join(', ')}.`,
        );
      }
      if (!parsedTopics.includes(candidate as McpDocTopic)) {
        parsedTopics.push(candidate as McpDocTopic);
      }
    }
    if (parsedTopics.length > 0) {
      mcpTopics = parsedTopics;
    }
  }

  let supportedOperation: Operation | undefined;
  if (map.supportedOperation !== undefined) {
    const opRaw = requireString(map, 'supportedOperation');
    if (!VALID_OPERATIONS.has(opRaw)) {
      throw new Error(
        `Invalid frontmatter "supportedOperation" "${opRaw}". Expected one of: ${operationOrder.join(', ')}.`,
      );
    }
    supportedOperation = opRaw as Operation;
  }

  return {
    frontmatter: {
      slug,
      path,
      section,
      order,
      title,
      h1,
      description,
      summary,
      agentPrompt,
      keywords,
      schemaType,
      reviewedAt,
      mcpTopic,
      ...(mcpTopics ? { mcpTopics } : {}),
      ...(supportedOperation ? { supportedOperation } : {}),
    },
    body,
  };
}

export function stripTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 47) {
    end -= 1;
  }
  return value.slice(0, end);
}

function stripMarkdownLinks(text: string): string {
  let out = '';
  let i = 0;
  while (i < text.length) {
    if (text[i] === '[') {
      const closeBracket = text.indexOf(']', i + 1);
      if (closeBracket === -1) {
        out += text.slice(i);
        break;
      }
      if (closeBracket > i + 1 && text[closeBracket + 1] === '(') {
        const closeParen = text.indexOf(')', closeBracket + 2);
        if (closeParen === -1) {
          out += text.slice(i);
          break;
        }
        if (closeParen > closeBracket + 2) {
          out += text.slice(i + 1, closeBracket);
          i = closeParen + 1;
          continue;
        }
        out += text.slice(i, closeParen + 1);
        i = closeParen + 1;
        continue;
      }
      out += text.slice(i, closeBracket + 1);
      i = closeBracket + 1;
      continue;
    }
    out += text[i]!;
    i += 1;
  }
  return out;
}

export function stripInlineMarkdown(text: string): string {
  // 1. Extract inline code spans before emphasis stripping so snake_case identifiers
  //    (e.g. `purge_job_outputs`) and globs (e.g. `resources/*`) survive verbatim.
  let sentinel = '\u0000C';
  while (text.includes(sentinel)) sentinel += 'X';

  const codeSpans: string[] = [];
  let out = '';
  let i = 0;
  while (i < text.length) {
    if (text[i] === '`') {
      let run = 1;
      while (text[i + run] === '`') run += 1;
      const closer = text.indexOf('`'.repeat(run), i + run);
      if (closer !== -1) {
        let code = text.slice(i + run, closer);
        if (
          code.length >= 2 &&
          code.startsWith(' ') &&
          code.endsWith(' ') &&
          code.trim().length > 0
        ) {
          code = code.slice(1, -1);
        }
        const token = `${sentinel}${codeSpans.length}\u0000`;
        codeSpans.push(code);
        out += token;
        i = closer + run;
        continue;
      }
    }
    out += text[i]!;
    i += 1;
  }

  // 2. Strip links and emphasis without touching intra-word snake_case underscores.
  out = stripMarkdownLinks(out)
    .replace(/\*\*([^*\n]+?)\*\*/g, '$1')
    .replace(/(?<![A-Za-z0-9_])__([^_\n]+?)__(?![A-Za-z0-9_])/g, '$1')
    .replace(/(?<!\*)\*(?!\s)([^*\n]+?)(?<!\s)\*(?!\*)/g, '$1')
    .replace(/(?<![A-Za-z0-9_])_(?!\s)([^_\n]+?)(?<!\s)_(?![A-Za-z0-9_])/g, '$1');

  // 3. Restore inline code text verbatim without backticks.
  for (let idx = 0; idx < codeSpans.length; idx += 1) {
    out = out.replaceAll(`${sentinel}${idx}\u0000`, codeSpans[idx]!);
  }

  return out.trim();
}

export function slugifyHeading(text: string): string {
  const plain = stripInlineMarkdown(text);
  const slug = plain
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'section';
}

interface ParsedFenceHeader {
  char: '`' | '~';
  length: number;
  language: string;
  tab?: string;
  title?: string;
}

function parseFenceHeader(line: string): ParsedFenceHeader | null {
  const match = /^ {0,3}(`{3,}|~{3,})([^\n]*)$/.exec(line);
  if (!match) return null;
  const fence = match[1]!;
  const char = fence[0] as '`' | '~';
  const info = match[2]!.trim();
  if (char === '`' && info.includes('`')) return null;

  const langMatch = /^([^\s"'=]+)(?:\s+(.*))?$/.exec(info);
  const language = langMatch ? langMatch[1]!.toLowerCase() : 'text';
  const meta = langMatch?.[2] ?? info;

  let tab: string | undefined;
  let title: string | undefined;
  const attrPattern = /\b(tab|title)=(?:"([^"]*)"|'([^']*)')/g;
  let attrMatch: RegExpExecArray | null;
  while ((attrMatch = attrPattern.exec(meta)) !== null) {
    const key = attrMatch[1]!;
    const value = (attrMatch[2] ?? attrMatch[3] ?? '').trim();
    if (key === 'tab' && value) tab = value;
    if (key === 'title' && value) title = value;
  }

  return {
    char,
    length: fence.length,
    language,
    ...(tab ? { tab } : {}),
    ...(title ? { title } : {}),
  };
}

function isClosingFence(line: string, char: '`' | '~', minLength: number): boolean {
  const match = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
  if (!match) return false;
  const fence = match[1]!;
  return fence[0] === char && fence.length >= minLength;
}

export function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);

  const cells: string[] = [];
  let current = '';
  let backtickTicks = 0;

  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]!;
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

function isTableSeparatorRow(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('-') || !trimmed.includes('|')) return false;
  const hasEdgePipes = trimmed.startsWith('|') || trimmed.endsWith('|');
  const stripped = trimmed.replace(/^\|/, '').replace(/\|$/, '');
  const parts = stripped.split('|');
  if (parts.length === 0 || (!hasEdgePipes && parts.length < 2)) return false;
  return parts.every((part) => /^\s*:?-{1,}:?\s*$/.test(part));
}

function isHorizontalRule(line: string): boolean {
  return /^ {0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/.test(line);
}

function isHeadingLine(line: string): boolean {
  return /^ {0,3}#{2,4}\s+.+/.test(line);
}

function isBlockquoteLine(line: string): boolean {
  return /^ {0,3}>/.test(line);
}

function parseListLine(line: string): { ordered: boolean; text: string } | null {
  const unordered = /^ {0,3}[-*+]\s+(.*)$/.exec(line);
  if (unordered) return { ordered: false, text: unordered[1]! };
  const ordered = /^ {0,3}\d+[.)]\s+(.*)$/.exec(line);
  if (ordered) return { ordered: true, text: ordered[1]! };
  return null;
}

function parseVideoLine(
  line: string,
): { src: string; poster: string; alt: string; caption?: string } | null {
  const match = /^!\[([^\]]+)\]\((\/(?!\/)[a-z0-9/-]+)\.mp4(?: (["'])((?:(?!\3).)+)\3)?\)\s*$/.exec(
    line,
  );
  if (!match) return null;
  const [, alt, path, , caption] = match;
  return { src: `${path}.mp4`, poster: `${path}.webp`, alt: alt!, ...(caption && { caption }) };
}

function isTableStart(lines: readonly string[], index: number): boolean {
  const header = lines[index];
  const sep = lines[index + 1];
  if (!header || !sep) return false;
  if (!header.includes('|')) return false;
  if (!isTableSeparatorRow(sep)) return false;
  const headerCells = splitTableRow(header);
  const sepCells = splitTableRow(sep);
  return headerCells.length > 0 && headerCells.length === sepCells.length;
}

function consumeFenceBlock(
  lines: readonly string[],
  startIndex: number,
  header: ParsedFenceHeader,
): { code: string; nextIndex: number } {
  const codeLines: string[] = [];
  let i = startIndex + 1;
  while (i < lines.length) {
    const line = lines[i]!;
    if (isClosingFence(line, header.char, header.length)) {
      return { code: codeLines.join('\n'), nextIndex: i + 1 };
    }
    codeLines.push(line);
    i += 1;
  }
  return { code: codeLines.join('\n'), nextIndex: i };
}

export function parseMarkdownBlocks(bodyMarkdown: string): {
  headings: DocHeading[];
  blocks: DocBlock[];
} {
  const lines = normalizeNewlines(bodyMarkdown).split('\n');
  const headings: DocHeading[] = [];
  const blocks: DocBlock[] = [];
  const usedIds = new Set<string>();
  const baseCounts = new Map<string, number>();

  const nextHeadingId = (text: string): string => {
    const base = slugifyHeading(text);
    const seen = baseCounts.get(base) ?? 0;
    let candidate = seen === 0 ? base : `${base}-${seen + 1}`;
    let count = seen + 1;
    while (usedIds.has(candidate)) {
      count += 1;
      candidate = `${base}-${count}`;
    }
    baseCounts.set(base, count);
    usedIds.add(candidate);
    return candidate;
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;

    if (!line.trim() || isHorizontalRule(line)) {
      i += 1;
      continue;
    }

    // 1. Fenced code block (and consecutive tab="..." blocks grouped into code-tabs)
    const fenceHeader = parseFenceHeader(line);
    if (fenceHeader) {
      const first = consumeFenceBlock(lines, i, fenceHeader);
      i = first.nextIndex;
      if (fenceHeader.tab) {
        const tabs: CodeTabItem[] = [
          { label: fenceHeader.tab, language: fenceHeader.language, code: first.code },
        ];
        while (i < lines.length) {
          let lookahead = i;
          while (lookahead < lines.length && !lines[lookahead]!.trim()) {
            lookahead += 1;
          }
          if (lookahead >= lines.length) break;
          const nextFence = parseFenceHeader(lines[lookahead]!);
          if (!nextFence?.tab) break;
          const nextBlock = consumeFenceBlock(lines, lookahead, nextFence);
          tabs.push({
            label: nextFence.tab,
            language: nextFence.language,
            code: nextBlock.code,
          });
          i = nextBlock.nextIndex;
        }
        blocks.push({ type: 'code-tabs', tabs });
      } else {
        blocks.push({
          type: 'code',
          language: fenceHeader.language,
          code: first.code,
          ...(fenceHeader.title ? { title: fenceHeader.title } : {}),
        });
      }
      continue;
    }

    // 2. Headings (## / ### / #### clamped to level 3)
    const headingMatch = /^ {0,3}(#{2,4})\s+(.+?)\s*#*\s*$/.exec(line);
    if (headingMatch) {
      const hashCount = headingMatch[1]!.length;
      const level: 2 | 3 = hashCount === 2 ? 2 : 3;
      const text = headingMatch[2]!.trim();
      const id = nextHeadingId(text);
      if (hashCount <= 3) {
        headings.push({ id, level, text: stripInlineMarkdown(text) });
      }
      blocks.push({ type: 'heading', id, level, text });
      i += 1;
      continue;
    }

    // 3. Callouts & blockquotes
    if (isBlockquoteLine(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && isBlockquoteLine(lines[i]!)) {
        quoteLines.push(lines[i]!.replace(/^ {0,3}> ?/, ''));
        i += 1;
      }
      const firstLine = quoteLines[0]?.trim() ?? '';
      const alertMatch = /^\[!(NOTE|IMPORTANT|WARNING|TIP)\](?:\s+(.*))?$/i.exec(firstLine);
      if (alertMatch) {
        const kind = alertMatch[1]!.toLowerCase() as DocCalloutKind;
        const remainder: string[] = [];
        if (alertMatch[2]?.trim()) remainder.push(alertMatch[2].trim());
        remainder.push(...quoteLines.slice(1));
        const text = remainder.join('\n').trim();
        blocks.push({
          type: 'callout',
          kind,
          title: CALLOUT_TITLES[kind],
          text,
        });
      } else {
        blocks.push({
          type: 'callout',
          kind: 'note',
          text: quoteLines.join('\n').trim(),
        });
      }
      continue;
    }

    // 4. GFM pipe table
    if (isTableStart(lines, i)) {
      const headers = splitTableRow(lines[i]!);
      i += 2; // Skip header + separator
      const rows: string[][] = [];
      while (i < lines.length) {
        const rowLine = lines[i]!;
        if (
          !rowLine.trim() ||
          !rowLine.includes('|') ||
          isHeadingLine(rowLine) ||
          isBlockquoteLine(rowLine) ||
          isHorizontalRule(rowLine) ||
          parseFenceHeader(rowLine) !== null
        ) {
          break;
        }
        const cells = splitTableRow(rowLine);
        const normalizedRow = headers.map((_, colIdx) => cells[colIdx] ?? '');
        rows.push(normalizedRow);
        i += 1;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    // 5. Ordered and unordered lists
    const listStart = parseListLine(line);
    if (listStart) {
      const ordered = listStart.ordered;
      const items: string[] = [listStart.text.trim()];
      i += 1;
      while (i < lines.length) {
        const current = lines[i]!;
        if (!current.trim()) {
          // Loose list lookahead: continue if next non-blank line is same list type
          let lookahead = i;
          while (lookahead < lines.length && !lines[lookahead]!.trim()) lookahead += 1;
          const nextItem = lookahead < lines.length ? parseListLine(lines[lookahead]!) : null;
          if (nextItem && nextItem.ordered === ordered) {
            i = lookahead;
            continue;
          }
          break;
        }
        const nextItem = parseListLine(current);
        if (nextItem) {
          if (nextItem.ordered !== ordered) break;
          items.push(nextItem.text.trim());
          i += 1;
          continue;
        }
        if (
          /^(?: {2,}|\t)\S/.test(current) &&
          !parseFenceHeader(current) &&
          !isHeadingLine(current) &&
          !isBlockquoteLine(current)
        ) {
          items[items.length - 1] = `${items[items.length - 1]} ${current.trim()}`.trim();
          i += 1;
          continue;
        }
        break;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }

    // 6. A clip of our own on a line of its own: ![what it shows](/folder/clip.mp4 "caption")
    const video = parseVideoLine(line);
    if (video) {
      blocks.push({ type: 'video', ...video });
      i += 1;
      continue;
    }

    // 7. Paragraph (pure plain text — zero HTML interpretation)
    const paragraphLines: string[] = [line.trim()];
    i += 1;
    while (i < lines.length) {
      const next = lines[i]!;
      if (
        !next.trim() ||
        isHorizontalRule(next) ||
        isHeadingLine(next) ||
        isBlockquoteLine(next) ||
        parseFenceHeader(next) !== null ||
        parseListLine(next) !== null ||
        parseVideoLine(next) !== null ||
        isTableStart(lines, i)
      ) {
        break;
      }
      paragraphLines.push(next.trim());
      i += 1;
    }
    blocks.push({ type: 'paragraph', text: paragraphLines.join(' ') });
  }

  return { headings, blocks };
}

function extractFaqItems(blocks: readonly DocBlock[]): FaqItem[] {
  const items: FaqItem[] = [];
  let currentQuestion: string | null = null;
  let answerParts: string[] = [];

  const flush = () => {
    if (!currentQuestion) return;
    const answer = answerParts.join(' ').replace(/\s+/g, ' ').trim();
    if (answer) {
      items.push({
        question: stripInlineMarkdown(currentQuestion),
        answer,
      });
    }
    currentQuestion = null;
    answerParts = [];
  };

  for (const block of blocks) {
    if (block.type === 'heading' && block.level === 2) {
      flush();
      currentQuestion = block.text;
      continue;
    }
    if (!currentQuestion) continue;
    if (block.type === 'paragraph') {
      answerParts.push(stripInlineMarkdown(block.text));
    } else if (block.type === 'list') {
      answerParts.push(block.items.map(stripInlineMarkdown).join(' '));
    } else if (block.type === 'callout') {
      answerParts.push(stripInlineMarkdown(block.text));
    } else if (block.type === 'heading' && block.level === 3) {
      answerParts.push(stripInlineMarkdown(block.text));
    } else if (block.type === 'table') {
      const summary = block.rows
        .map((row) =>
          row
            .map((cell, idx) => `${block.headers[idx] ?? ''}: ${stripInlineMarkdown(cell)}`)
            .join(', '),
        )
        .join('; ');
      if (summary) answerParts.push(summary);
    }
  }
  flush();
  return items;
}

export function parseMarkdownDocument(raw: string): DocPage {
  const { frontmatter, body } = parseFrontmatter(raw);
  const bodyMarkdown = body.trim();
  const { headings, blocks } = parseMarkdownBlocks(bodyMarkdown);
  const faqItems = frontmatter.schemaType === 'FAQPage' ? extractFaqItems(blocks) : [];

  return {
    frontmatter,
    bodyMarkdown,
    headings,
    blocks,
    faqItems,
  };
}
