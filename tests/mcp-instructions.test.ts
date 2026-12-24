import { describe, expect, it } from 'vitest';
import { buildApp } from '../apps/server/src/app';
import type { ServerExtension } from '../apps/server/src/extensions';

// Claude Code cuts server instructions, and tool descriptions it loads upfront, at 4,096
// characters, and at 2,048 before v2.1.296. The rest is lost without a warning, so both must fit
// the older limit. https://code.claude.com/docs/en/mcp#for-mcp-server-authors
const DESCRIPTION_LIMIT = 2_048;
// An operator's own lines are added to these, so Core leaves them room under 2,000.
const CORE_LIMIT = 1_250;

async function mcp(url: '/mcp' | '/mcp/readonly', extensions: ServerExtension[] = []) {
  const app = await buildApp({
    publicUrl: 'https://gateway.example',
    env: { NODE_ENV: 'test' },
    extensions,
  });
  try {
    const rpc = async (method: string, params: object) => {
      const response = await app.inject({
        url,
        method: 'POST',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        payload: { jsonrpc: '2.0', id: 1, method, params },
      });
      return response.json().result;
    };
    const { instructions } = await rpc('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'test', version: '1.0' },
    });
    const { tools } = await rpc('tools/list', {});
    return {
      instructions: instructions as string,
      tools: new Map<string, string>(
        tools.map((tool: { name: string; description: string }) => [tool.name, tool.description]),
      ),
    };
  } finally {
    await app.close();
  }
}

describe('MCP server instructions', () => {
  it('fit what a client shows, with room for an operator to add its own', async () => {
    const { instructions, tools } = await mcp('/mcp');
    expect(instructions.length).toBeLessThan(CORE_LIMIT);
    expect((await mcp('/mcp/readonly')).instructions.length).toBeLessThan(DESCRIPTION_LIMIT);
    for (const [name, description] of tools)
      expect(description.length, name).toBeLessThan(DESCRIPTION_LIMIT);
  });

  it('keep the money rules, in the instructions and beside the tools they are about', async () => {
    const { instructions, tools } = await mcp('/mcp');
    const generate = tools.get('generate')!;
    for (const text of [instructions, generate]) {
      // The user agrees to the route, the price and the most it can cost.
      expect(text).toMatch(/confirm the route, price and maxCostMicros with the user/i);
      // Only managed billing with a cap of 0 may go without that question. With no cap, or with
      // the user's own provider key, a call may not.
      expect(text).toMatch(/\bunless billing is managed and maxCostMicros is 0, /i);
      expect(text).toContain('recommendedMaxCostMicros');
      expect(text).toContain('idempotencyKey');
      // Look first. The same key never makes a second job, and a new one could.
      expect(text).toMatch(/job_get with (?:id\.|the same idempotencyKey)/);
      expect(text).toMatch(/if it finds no job, repeat the same generate call with the same key/i);
      expect(text).toMatch(/never recover with a new key/i);
      expect(text).toContain('alternativeRoute');
    }
    expect(tools.get('job_get')).toMatch(/idempotencyKey .*without resubmitting/);
    // The long instructions used to hold these. Now only the tools do.
    expect(tools.get('balance')).toMatch(/maxCostMicros 0/);
    expect(generate).toMatch(/Open or Download link/);
    expect(generate).toMatch(/with billing byok the user.s provider charges them/i);
    expect(tools.get('upload_asset')).toContain('ONLY for local/shell agents');
  });

  it('put an operator’s lines first on /mcp, where the end can be cut off', async () => {
    const extension: ServerExtension = {
      id: 'test-lines',
      getMcpInstructions: ({ mode }) => `Operator lines for ${mode}.`,
    };
    const full = (await mcp('/mcp', [extension])).instructions;
    expect(full.startsWith('Operator lines for full.')).toBe(true);
    expect(full).toContain((await mcp('/mcp')).instructions);
    const readonly = (await mcp('/mcp/readonly', [extension])).instructions;
    expect(readonly).toMatch(/^Read-only OpenGen MCP server/);
    expect(readonly).toContain('Operator lines for readonly.');
  });
});
