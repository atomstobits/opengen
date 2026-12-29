// REST, MCP and OpenAPI use the same canonical schema registry.
export {
  canonicalizeGenerationOperation,
  canonicalizeGenerationResolution,
  generationSchema,
  normalizeGenerationInputRaw,
  routingSchema,
  parseGenerationRequest,
} from '@media-router/contracts/generation';

/** A limit can become stricter after a job was accepted. Its repeat must lead to that job. */
export const acceptedJobMessage = (jobId: string) =>
  `This key already has job ${jobId}, and its request no longer passes validation. Recover the job with job_get or the submission lookup. Never submit it again under a new key.`;
