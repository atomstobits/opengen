import { DOC_TOPICS, searchDocPages, type McpDocTopic } from '@media-router/docs';

export { DOC_TOPICS };
export type DocTopic = McpDocTopic;

export function searchOpenGenDocs(options: {
  query: string;
  topic?: DocTopic;
  limit?: number;
  publicOrigin: string;
  fullContent?: boolean;
  maxContentChars?: number;
}) {
  return searchDocPages(options);
}
