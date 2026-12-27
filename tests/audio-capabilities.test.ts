import { describe, it, expect } from 'vitest';
import { catalog, searchCatalog, getModelDetail, generationProfiles } from '@media-router/catalog';
import { audioTaskExample, audioTasksFor, type AudioCapability } from '@media-router/contracts';
import { parseGenerationRequest, validateRouteInput } from '@media-router/contracts/generation';
import { buildModelConnectGuide } from '@media-router/docs';
import { buildApp } from '../apps/server/src/app';
import { getPlaygroundFields } from '../apps/web/app/playground-fields';

const seed = 'bytedance/seed-audio-1.5';
const ids = (capability: AudioCapability, providerId?: string) =>
  searchCatalog('', { capability, providerId })
    .map((m) => m.id)
    .sort();
describe('Audio discovery and workflow contracts', () => {
  it('returns capabilities only for compatible regional model operations', () => {
    expect(ids('voice-cloning').filter((id) => id !== 'alibaba/cosyvoice-v3-plus')).toEqual([
      'alibaba/cosyvoice-v3-flash',
      seed,
      'qwen/qwen3-tts',
    ]);
    expect(ids('custom-voice-id', 'xai')).toEqual(['xai/grok-tts']);
    expect(ids('custom-voice-id', 'atlascloud')).toEqual([]);
    expect(ids('audio-separation', 'byteplus')).toEqual([]);
    expect(ids('audio-separation', 'fal')).toEqual([seed]);
    expect(ids('dialogue', 'elevenlabs')).toEqual(['elevenlabs/eleven-v3', 'elevenlabs/eleven-v4']);
    expect(ids('dialogue', 'runway')).toEqual([]);
    expect(ids('native-audio')).toContain('bytedance/seedance-2.6');
    expect(searchCatalog('voice design', { providerId: 'alibaba' })).toEqual([]);
    expect(
      searchCatalog('voice cloning', { modality: 'audio' })
        .map((m) => m.id)
        .sort(),
    ).toEqual(ids('voice-cloning'));
    for (const model of catalog.models.filter((m) => m.modality === 'audio')) {
      const profiles = generationProfiles(model.id);
      const capabilities = new Set(profiles.flatMap((p) => p.capabilities.audioTasks ?? []));
      expect(new Set(model.audioCapabilities), model.id).toEqual(capabilities);
      for (const op of audioTasksFor(model.id)) {
        const input = audioTaskExample(op);
        const req = parseGenerationRequest({ modelId: model.id, operation: op, input });
        const d = getModelDetail(model.id, op)!;
        expect(d.routes.length).toBeGreaterThan(0);
        for (const route of d.routes) expect(validateRouteInput(req, route)).toEqual([]);
        const guide = buildModelConnectGuide({
          modelId: model.id,
          operation: op,
          origin: 'https://opengen.dev',
          catalog,
        });
        if (op === 'voice-cloning' || op === 'audio-separation')
          expect(guide.assetMediaType).toBe('audio/wav');
        if (op === 'video-translation' || op === 'video-dubbing')
          expect(guide.assetMediaType).toBe('video/mp4');
        if (op === 'image-to-audio') expect(guide.assetMediaType).toBe('image/png');
        expect(guide.sampleRequest.operation).toBe(op);
      }
    }
  });
  it('documents lifecycle and limits by exact model and deployment', () => {
    expect(getModelDetail('openai/gpt-4o-mini-tts')!.model.lifecycle?.shutdownOn).toBe(
      '2027-01-06',
    );
    expect(getModelDetail('elevenlabs/eleven-v4', 'text-to-dialogue')!.routes[0]?.status).toBe(
      'documented',
    );
    expect(
      getModelDetail('elevenlabs/eleven-v4', 'text-to-speech')!.routes.find(
        (r) => r.adapter === 'elevenlabs',
      )?.status,
    ).toBe('live-verified');
    expect(getModelDetail('elevenlabs/turbo-v2.5')!.model.lifecycle?.status).toBe('deprecated');
    for (const modelId of ['elevenlabs/eleven-v4', 'elevenlabs/eleven-v4-turbo']) {
      const req = parseGenerationRequest({
        modelId,
        operation: 'text-to-speech',
        input: { prompt: 'x'.repeat(100000) },
      });
      for (const r of getModelDetail(modelId, 'text-to-speech')!.routes) {
        const limit =
          r.adapter === 'elevenlabs'
            ? 100000
            : r.adapter === 'fal'
              ? 5000
              : r.adapter === 'runway'
                ? 2500
                : 10000;
        expect(validateRouteInput(req, r).length === 0, r.id).toBe(r.adapter === 'elevenlabs');
        expect(
          getPlaygroundFields(modelId, 'text-to-speech', r).find((f) => f.name === 'prompt')?.schema
            .maxLength,
        ).toBe(limit);
      }
    }
  });
  it.each(['elevenlabs/eleven-v4', 'elevenlabs/eleven-v4-turbo'])(
    'applies the Unicode character limit at the %s request envelope',
    (modelId) => {
      const parse = (prompt: string) =>
        parseGenerationRequest({ modelId, operation: 'text-to-speech', input: { prompt } });
      // Zod counts code points for strings, including supplementary characters.
      const atLimit = '🎵'.repeat(100_000);
      expect(parse(atLimit).input.prompt).toBe(atLimit);
      expect(() => parse(atLimit + 'a')).toThrow();
    },
  );
  it('rejects missing or incompatible sources, speakers and language codes', () => {
    for (const operation of [
      'audio-separation',
      'video-dubbing',
      'image-to-audio',
      'video-translation',
      'voice-cloning',
    ])
      expect(() => parseGenerationRequest({ modelId: seed, operation, input: {} })).toThrow();
    expect(() =>
      parseGenerationRequest({
        modelId: seed,
        operation: 'video-translation',
        input: { sourceVideo: { assetKey: 'clip' }, targetLanguage: 'invalid' },
      }),
    ).toThrow();
    expect(() =>
      parseGenerationRequest({
        modelId: 'elevenlabs/eleven-v3',
        operation: 'text-to-dialogue',
        input: { prompt: 'Only one speaker' },
      }),
    ).toThrow();
    expect(() =>
      parseGenerationRequest({
        modelId: 'qwen/qwen3-tts',
        operation: 'voice-design',
        input: { prompt: 'No voice description' },
      }),
    ).toThrow();
  });
  it('keeps REST and MCP discovery, task profiles and Reverse Video prompts aligned', async () => {
    const app = await buildApp({ publicUrl: 'https://opengen.dev', env: { NODE_ENV: 'test' } });
    try {
      const mcp = async (method: string, params: object) =>
        (
          await app.inject({
            url: '/mcp/readonly',
            method: 'POST',
            headers: {
              accept: 'application/json, text/event-stream',
              'content-type': 'application/json',
            },
            payload: { jsonrpc: '2.0', id: 1, method, params },
          })
        ).json().result;
      const rest = await app.inject({ method: 'GET', url: '/v1/models?capability=voice-cloning' });
      const m = await mcp('tools/call', {
        name: 'find_models',
        arguments: { capability: 'voice-cloning' },
      });
      expect(m.structuredContent.models.map((x: { id: string }) => x.id).sort()).toEqual(
        ids('voice-cloning'),
      );
      const matchIds = (rows: Array<{ id: string }>) => rows.map((row) => row.id);
      expect(matchIds(rest.json().data)).toEqual(matchIds(m.structuredContent.models));
      for (const operation of ['text-to-speech', 'text-to-dialogue'] as const) {
        const matches = await mcp('tools/call', {
          name: 'find_models',
          arguments: { collection: 'text-to-speech', providerId: 'elevenlabs', operation },
        });
        const v4 = matches.structuredContent.models.find(
          (model: { id: string }) => model.id === 'elevenlabs/eleven-v4',
        );
        // The evidence shown is for the requested operation, not for the route as a whole.
        expect(v4.startingPrices[0].status).toBe(
          operation === 'text-to-speech' ? 'live-verified' : 'documented',
        );
      }
      const retiring = getModelDetail('openai/gpt-4o-mini-tts')!;
      const byRoute = await mcp('tools/call', {
        name: 'get_model',
        arguments: { id: retiring.routes[0]!.id },
      });
      expect(byRoute.structuredContent.model).toMatchObject({
        lifecycle: retiring.model.lifecycle,
        audioCapabilities: retiring.model.audioCapabilities,
      });
      const d = await mcp('tools/call', {
        name: 'get_model',
        arguments: { id: seed, operation: 'video-translation' },
      });
      expect(d.structuredContent.model.generationProfiles[0].capabilities.outputs).toEqual([
        'video',
        'audio',
      ]);
      expect(d.structuredContent.routes.map((r: { providerId: string }) => r.providerId)).toEqual([
        'fal',
      ]);
      const prompt = await mcp('prompts/get', { name: 'reverse-video', arguments: {} });
      expect(prompt.messages[0].content.text).toContain('capability');
      expect(prompt.messages[0].content.text).toContain('detail="full"');
    } finally {
      await app.close();
    }
  });
});
