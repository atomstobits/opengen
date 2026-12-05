'use client';

import { usePublicOrigin } from '../public-origin';
import { CopyButton } from '../ui';
import { buildDocsMarkdown } from './docs-markdown';

export function CopyDocsMarkdownButton() {
  const origin = usePublicOrigin();
  return (
    <CopyButton
      text={buildDocsMarkdown(origin)}
      label="Copy page as Markdown"
      className="button button-outline"
    />
  );
}
