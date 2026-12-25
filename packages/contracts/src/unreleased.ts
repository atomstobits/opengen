import type { Operation } from './index';

/**
 * Operations that are merged but not offered yet. They stay out of the catalog, the API and MCP
 * schemas, the docs, the website and the command line. Only a test environment that sets
 * NEXT_PUBLIC_OPENGEN_UNRELEASED=1 (when it builds the website, and when it starts a server) shows them.
 *
 * To release one, write it into the lists that spread this constant and remove it here.
 */
export const unreleasedOperations: readonly Operation[] =
  process.env.NEXT_PUBLIC_OPENGEN_UNRELEASED === '1' ? ['code-to-video'] : [];
