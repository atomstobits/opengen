import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { modelSeries } from '@media-router/catalog';
import { getDocByPath } from '@media-router/docs';
import { connectActions, connectCommand } from '../apps/web/app/docs/clients/connect-actions';

const root = resolve(import.meta.dirname, '..');
const readme = readFileSync(resolve(root, 'README.md'), 'utf8');
const opening = readme.slice(0, readme.indexOf('\n## '));
const origin = 'https://opengen.dev';
const signupOffer = readFileSync(resolve(root, 'apps/web/app/signup-offer.tsx'), 'utf8');
/** Leaves out the parts a script writes. */
const typed = readme.replace(/<!-- BEGIN:(\w+) -->[\s\S]*?<!-- END:\1 -->/g, '');
const links = [...readme.matchAll(/\]\(([^)\s]+)\)|<(https?:[^>\s]+)>/g)].map(
  ([, inline, bare]) => (inline ?? bare)!,
);

describe('README', () => {
  it('opens with what OpenGen is, what it replaces and three ways to start', () => {
    const visible = opening
      .replace(/```[\s\S]*?```/g, '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/[*#`]/g, '');
    expect(visible.length).toBeLessThanOrEqual(850);
    expect(opening).toContain('alternative to calling [fal.ai](https://fal.ai) or [Replicate]');
    // The two "alternative" topics are only fair while this is said up front.
    expect(opening).toContain('OpenGen does not run models itself');
    // Same words as the site's own sign-up button. The site drops the offer by itself when the
    // server's end date passes. Nothing here notices that, so change the README the same day.
    const signup = signupOffer.match(/generationSignupLabel = '([^']+)'/)![1];
    expect(opening).toContain(`[${signup}](${origin}/auth/login`);
    const claude = connectActions(origin).find(({ name }) => name === 'Claude')!.link!;
    expect(opening).toContain(`[${claude.label}](${claude.href})`);
    expect(opening).toContain(connectCommand('claude-code', origin));
  });

  it('types no counts that go stale', () => {
    // It once said "all 14 provider adapters" when there were 15.
    expect(
      typed.match(
        /\b\d+[\s-](?:[\w-]+\s){0,3}(?:tools?|endpoints?|providers?|adapters?|routes?|models?|series)\b/gi,
      ),
    ).toBeNull();
  });

  it('links only to pages and files that exist', () => {
    const pages = new Set([
      ...['/models', '/docs', '/docs/api', '/docs/clients', '/setup.md', '/llms.txt', '/app/keys'],
      ...modelSeries.flatMap(({ id }) => [`/${id}`, `/${id}.md`]),
    ]);
    for (const link of links) {
      if (/^https?:/.test(link)) {
        const url = new URL(link);
        if (url.origin !== origin || ['/', '/auth/login'].includes(url.pathname)) continue;
        expect(pages.has(url.pathname) || !!getDocByPath(url.pathname), link).toBe(true);
      } else {
        // GitHub's robots.txt keeps most crawlers out of folder pages, so link to files.
        const path = resolve(root, link.split('#')[0]!);
        expect(existsSync(path) && statSync(path).isFile(), link).toBe(true);
      }
    }
  });

  it('keeps the GitHub description and topics within what GitHub accepts', () => {
    // GitHub cannot read these from a file. package.json holds the copy that gets reviewed.
    const { description, keywords } = JSON.parse(
      readFileSync(resolve(root, 'package.json'), 'utf8'),
    ) as { description: string; keywords: string[] };
    expect(description.length).toBeLessThanOrEqual(350);
    expect(new Set(keywords).size).toBe(keywords.length);
    expect(keywords.length).toBeLessThanOrEqual(20);
    for (const topic of keywords) expect(topic).toMatch(/^[a-z0-9][a-z0-9-]{0,49}$/);
    for (const topic of keywords.filter((name) => name.endsWith('-alternative')))
      expect(opening.toLowerCase().replace(/[^a-z]+/g, '-')).toContain(
        topic.replace(/-alternative$/, ''),
      );
  });
});
