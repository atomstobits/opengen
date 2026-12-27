import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { Deployment } from '@media-router/contracts';
import { alibabaCredentials, normalizeAlibabaEndpoint } from './adapters.js';
import { openVault, sealVault } from './vault.js';

export interface AttemptCredentialScope {
  workspaceId: string;
  jobId: string;
  attempt: number;
  deployment: Deployment;
  billing?: 'managed' | 'byok';
}
interface CredentialRow {
  identity: string;
  kind: 'injected' | 'managed' | 'byok';
  ciphertext: string | null;
}
const denied = () =>
  Object.assign(
    new Error(
      'The original provider credential snapshot is unavailable. Restore it or obtain operator reconciliation; no replacement credential was used.',
    ),
    { code: 'original_credentials_unavailable', statusCode: 409 },
  );
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const providerFields: Record<string, readonly string[]> = {
  byteplus: [
    'BYTEPLUS_API_KEY',
    'BYTEPLUS_ASSETS_ACCESS_KEY',
    'BYTEPLUS_ASSETS_SECRET_KEY',
    'BYTEPLUS_ASSETS_GROUP_ID',
    'BYTEPLUS_ASSETS_PROJECT_NAME',
  ],
  fal: ['FAL_KEY', 'FAL_END_USER_ID', 'FAL_BILLING_KEY'],
  openai: ['OPENAI_API_KEY'],
  xai: ['XAI_API_KEY'],
  minimax: ['MINIMAX_API_KEY'],
  google: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
  replicate: ['REPLICATE_API_TOKEN'],
  runway: ['RUNWAYML_API_SECRET'],
  pika: ['PIKA_API_KEY'],
  kling: ['KLING_API_KEY'],
  bfl: ['BFL_API_KEY'],
  elevenlabs: ['ELEVENLABS_API_KEY'],
  atlascloud: ['ATLASCLOUD_API_KEY'],
  meta: ['META_API_KEY', 'MODEL_API_KEY'],
  opengen: ['OPENGEN_CODE_VIDEO_TOKEN'],
};
/** Only this deployment's configured credentials, never the complete process environment. */
export function snapshotCredentialEnvironment(
  deployment: Deployment,
  env: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  const names = new Set(
    (deployment.providerId === 'byteplus' && deployment.id.startsWith('byteplus-voice-')) ||
      deployment.id === 'fal-seedance-us-account-enabled'
      ? []
      : (providerFields[deployment.providerId] ?? []),
  );
  if (deployment.id === 'fal-seedance-us-account-enabled') {
    names.add('FAL_END_USER_ID');
    names.add('FAL_BILLING_KEY');
  }
  if (deployment.credentialEnv) names.add(deployment.credentialEnv);
  if (deployment.endpointEnv) names.add(deployment.endpointEnv);
  if (deployment.providerId === 'alibaba') {
    const prefix = `ALIBABA_${deployment.endpointRegion.toUpperCase().replaceAll('-', '_')}`;
    for (const key of [
      `${prefix}_API_KEY`,
      `${prefix}_ENDPOINT`,
      'ALIBABA_REGION',
      'DASHSCOPE_API_KEY',
      'ALIBABA_ENDPOINT',
    ])
      names.add(key);
  }
  return Object.fromEntries(
    [...names]
      .sort()
      .filter((name) => env[name] !== undefined)
      .map((name) => [name, env[name]]),
  ) as NodeJS.ProcessEnv;
}
function assignKnownCredentialEnv(
  env: NodeJS.ProcessEnv,
  name: string | null | undefined,
  apiKey: string,
): void {
  switch (name) {
    case 'BYTEPLUS_API_KEY':
      env.BYTEPLUS_API_KEY = apiKey;
      return;
    case 'BYTEPLUS_VOICE_AP_SOUTHEAST_1_API_KEY':
      env.BYTEPLUS_VOICE_AP_SOUTHEAST_1_API_KEY = apiKey;
      return;
    case 'BYTEPLUS_VOICE_EU_WEST_API_KEY':
      env.BYTEPLUS_VOICE_EU_WEST_API_KEY = apiKey;
      return;
    case 'FAL_KEY':
      env.FAL_KEY = apiKey;
      return;
    case 'FAL_SEEDANCE_US_KEY':
      env.FAL_SEEDANCE_US_KEY = apiKey;
      return;
    case 'OPENAI_API_KEY':
      env.OPENAI_API_KEY = apiKey;
      return;
    case 'XAI_API_KEY':
      env.XAI_API_KEY = apiKey;
      return;
    case 'MINIMAX_API_KEY':
      env.MINIMAX_API_KEY = apiKey;
      return;
    case 'GEMINI_API_KEY':
      env.GEMINI_API_KEY = apiKey;
      return;
    case 'GOOGLE_API_KEY':
      env.GOOGLE_API_KEY = apiKey;
      return;
    case 'REPLICATE_API_TOKEN':
      env.REPLICATE_API_TOKEN = apiKey;
      return;
    case 'RUNWAYML_API_SECRET':
      env.RUNWAYML_API_SECRET = apiKey;
      return;
    case 'PIKA_API_KEY':
      env.PIKA_API_KEY = apiKey;
      return;
    case 'KLING_API_KEY':
      env.KLING_API_KEY = apiKey;
      return;
    case 'BFL_API_KEY':
      env.BFL_API_KEY = apiKey;
      return;
    case 'ELEVENLABS_API_KEY':
      env.ELEVENLABS_API_KEY = apiKey;
      return;
    case 'ATLASCLOUD_API_KEY':
      env.ATLASCLOUD_API_KEY = apiKey;
      return;
    case 'META_API_KEY':
      env.META_API_KEY = apiKey;
      return;
    case 'MODEL_API_KEY':
      env.MODEL_API_KEY = apiKey;
      return;
    case 'DASHSCOPE_API_KEY':
      env.DASHSCOPE_API_KEY = apiKey;
      return;
    case 'ALIBABA_AP_SOUTHEAST_1_API_KEY':
      env.ALIBABA_AP_SOUTHEAST_1_API_KEY = apiKey;
      return;
    case 'ALIBABA_US_EAST_1_API_KEY':
      env.ALIBABA_US_EAST_1_API_KEY = apiKey;
      return;
    case 'ALIBABA_EU_CENTRAL_1_API_KEY':
      env.ALIBABA_EU_CENTRAL_1_API_KEY = apiKey;
      return;
    case 'ALIBABA_CN_HONGKONG_API_KEY':
      env.ALIBABA_CN_HONGKONG_API_KEY = apiKey;
      return;
    case 'ALIBABA_AP_NORTHEAST_1_API_KEY':
      env.ALIBABA_AP_NORTHEAST_1_API_KEY = apiKey;
      return;
    case 'ALIBABA_CN_BEIJING_API_KEY':
      env.ALIBABA_CN_BEIJING_API_KEY = apiKey;
      return;
    default:
      return;
  }
}

function assignKnownAlibabaEndpointEnv(
  env: NodeJS.ProcessEnv,
  name: string | null | undefined,
  endpoint: string,
): void {
  switch (name) {
    case 'ALIBABA_ENDPOINT':
      env.ALIBABA_ENDPOINT = endpoint;
      return;
    case 'ALIBABA_AP_SOUTHEAST_1_ENDPOINT':
      env.ALIBABA_AP_SOUTHEAST_1_ENDPOINT = endpoint;
      return;
    case 'ALIBABA_US_EAST_1_ENDPOINT':
      env.ALIBABA_US_EAST_1_ENDPOINT = endpoint;
      return;
    case 'ALIBABA_EU_CENTRAL_1_ENDPOINT':
      env.ALIBABA_EU_CENTRAL_1_ENDPOINT = endpoint;
      return;
    case 'ALIBABA_CN_HONGKONG_ENDPOINT':
      env.ALIBABA_CN_HONGKONG_ENDPOINT = endpoint;
      return;
    case 'ALIBABA_AP_NORTHEAST_1_ENDPOINT':
      env.ALIBABA_AP_NORTHEAST_1_ENDPOINT = endpoint;
      return;
    case 'ALIBABA_CN_BEIJING_ENDPOINT':
      env.ALIBABA_CN_BEIJING_ENDPOINT = endpoint;
      return;
    default:
      return;
  }
}

export function connectionEnvironment(
  deployment: Deployment,
  values: Record<string, string>,
): NodeJS.ProcessEnv {
  const env = {} as NodeJS.ProcessEnv;
  if (values.apiKey !== undefined) {
    assignKnownCredentialEnv(env, deployment.credentialEnv, values.apiKey);
  }
  if (deployment.providerId === 'alibaba') {
    const prefix = `ALIBABA_${deployment.endpointRegion.toUpperCase().replaceAll('-', '_')}`;
    if (values.apiKey !== undefined) {
      assignKnownCredentialEnv(env, `${prefix}_API_KEY`, values.apiKey);
    }
    if (values.endpoint) {
      assignKnownAlibabaEndpointEnv(env, deployment.endpointEnv, values.endpoint);
      assignKnownAlibabaEndpointEnv(env, `${prefix}_ENDPOINT`, values.endpoint);
    }
  }
  return env;
}
const alibabaRegionCodes = [
  'ap-southeast-1',
  'us-east-1',
  'eu-central-1',
  'cn-hongkong',
  'ap-northeast-1',
  'cn-beijing',
] as const;

const dnsLabelPattern = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

function deriveLegacyAlibabaEndpoint(
  deployment: Deployment,
  workspaceId: string,
  runtimeEnv: NodeJS.ProcessEnv,
): string | null {
  if (!dnsLabelPattern.test(workspaceId)) return null;
  const region = deployment.endpointRegion.toLowerCase();
  if (!dnsLabelPattern.test(region)) return null;
  const prefix = `ALIBABA_${deployment.endpointRegion.toUpperCase().replaceAll('-', '_')}`;
  const ws = workspaceId.toLowerCase();

  // 1. Same-region configured runtime endpoint: replace only the leading workspace label
  // so legacy managed/BYOK snapshots always recover against their original frozen workspace.
  const sameRegionCandidate = normalizeAlibabaEndpoint(
    (deployment.endpointEnv ? runtimeEnv[deployment.endpointEnv] : undefined) ||
      runtimeEnv[`${prefix}_ENDPOINT`] ||
      (runtimeEnv.ALIBABA_REGION === deployment.endpointRegion
        ? runtimeEnv.ALIBABA_ENDPOINT
        : undefined),
  );
  if (sameRegionCandidate) {
    const parsed = new URL(sameRegionCandidate);
    const labels = parsed.hostname.toLowerCase().split('.');
    if (labels.length >= 4 && labels[1] === region) {
      const recovered = normalizeAlibabaEndpoint(
        `https://${ws}.${labels.slice(1).join('.')}${parsed.pathname}`,
      );
      if (recovered) return recovered;
    }
  }

  // 2. Any other configured regional Alibaba endpoint in the runtime environment.
  for (const otherRegion of alibabaRegionCodes) {
    const otherPrefix = `ALIBABA_${otherRegion.toUpperCase().replaceAll('-', '_')}`;
    const otherCandidate = normalizeAlibabaEndpoint(runtimeEnv[`${otherPrefix}_ENDPOINT`]);
    if (!otherCandidate) continue;
    const parsed = new URL(otherCandidate);
    const labels = parsed.hostname.toLowerCase().split('.');
    if (labels.length >= 4 && labels[1] === otherRegion) {
      const recovered = normalizeAlibabaEndpoint(
        `https://${ws}.${region}.${labels.slice(2).join('.')}${parsed.pathname}`,
      );
      if (recovered) return recovered;
    }
  }

  // 3. Explicit operator recovery template for BYOK-only deployments without managed Alibaba envs.
  const template = runtimeEnv.ALIBABA_LEGACY_ENDPOINT_TEMPLATE;
  if (template && template.includes('{workspaceId}') && template.includes('{region}')) {
    const recovered = normalizeAlibabaEndpoint(
      template.replaceAll('{workspaceId}', ws).replaceAll('{region}', region),
    );
    if (recovered) return recovered;
  }

  return null;
}

/**
 * Upgrade-only recovery for previously frozen Alibaba attempt snapshots that persisted
 * ALIBABA_<REGION>_WORKSPACE_ID (or shared ALIBABA_WORKSPACE_ID) before endpoint env vars.
 * Only trusted operator runtime configuration (never mutable customer connections) may supply
 * the legacy origin suffix, and new admissions still strictly require an explicit endpoint URL.
 */
export function recoverLegacyAlibabaSnapshotEnv(
  deployment: Deployment,
  frozenEnv: NodeJS.ProcessEnv,
  runtimeEnv: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  if (deployment.providerId !== 'alibaba') return frozenEnv;
  if (alibabaCredentials(deployment, frozenEnv) !== null) return frozenEnv;
  const prefix = `ALIBABA_${deployment.endpointRegion.toUpperCase().replaceAll('-', '_')}`;
  const regionalKey =
    (deployment.credentialEnv ? frozenEnv[deployment.credentialEnv] : undefined) ||
    frozenEnv[`${prefix}_API_KEY`];
  const regionalWorkspace = frozenEnv[`${prefix}_WORKSPACE_ID`];
  if (regionalKey && regionalWorkspace) {
    const endpoint = deriveLegacyAlibabaEndpoint(deployment, regionalWorkspace, runtimeEnv);
    if (!endpoint) return frozenEnv;
    return {
      ...frozenEnv,
      ...(deployment.endpointEnv ? { [deployment.endpointEnv]: endpoint } : {}),
      [`${prefix}_ENDPOINT`]: endpoint,
    };
  }
  if (
    frozenEnv.ALIBABA_REGION === deployment.endpointRegion &&
    frozenEnv.DASHSCOPE_API_KEY &&
    frozenEnv.ALIBABA_WORKSPACE_ID
  ) {
    const endpoint = deriveLegacyAlibabaEndpoint(
      deployment,
      frozenEnv.ALIBABA_WORKSPACE_ID,
      runtimeEnv,
    );
    if (!endpoint) return frozenEnv;
    return {
      ...frozenEnv,
      ALIBABA_ENDPOINT: endpoint,
    };
  }
  return frozenEnv;
}

/** Private immutable attempt credentials. No customer DTO or receipt contains ciphertext or keys. */
export class AttemptCredentialStore {
  constructor(
    private readonly pool: Pool,
    private readonly options: {
      vaultKey?: string;
      env: NodeJS.ProcessEnv;
      injected: boolean;
      injectedIdentity?: string;
    },
  ) {}
  private context(scope: AttemptCredentialScope) {
    return `provider-job:${scope.workspaceId}:${scope.jobId}:${scope.deployment.id}`;
  }
  /** Read-only current credential revision identity matching freezeAdmission(), without writing rows. */
  async currentIdentity(
    workspaceId: string,
    deployment: Deployment,
    billing: AttemptCredentialScope['billing'],
  ): Promise<string | null> {
    if (billing === 'byok') {
      const connection = (
        await this.pool.query<{ ciphertext: string }>(
          'SELECT ciphertext FROM mr_connections WHERE workspace_id=$1 AND deployment_id=$2',
          [workspaceId, deployment.id],
        )
      ).rows[0];
      if (!connection) return null;
      return `byok:${digest(connection.ciphertext)}`;
    }
    if (this.options.injected) {
      return `injected:${digest([this.options.injectedIdentity ?? 'fixture', deployment.providerId])}`;
    }
    const env = snapshotCredentialEnvironment(deployment, this.options.env);
    return `managed:${digest(env)}`;
  }
  /** Same caller-owned transaction as attempt intent, before any provider submit. */
  async freezeAdmission(client: PoolClient, scope: AttemptCredentialScope): Promise<string> {
    let row: CredentialRow;
    if (scope.billing === 'byok') {
      const connection = (
        await client.query(
          'SELECT ciphertext FROM mr_connections WHERE workspace_id=$1 AND deployment_id=$2 FOR SHARE',
          [scope.workspaceId, scope.deployment.id],
        )
      ).rows[0];
      if (!connection) throw denied();
      // Re-encrypt under attempt-specific AAD. Removal/rotation of the mutable connection
      // cannot redirect accepted work to a different provider account.
      const values = openVault<Record<string, string>>(
        connection.ciphertext,
        this.options.vaultKey,
        `${scope.workspaceId}:${scope.deployment.id}`,
      );
      row = {
        kind: 'byok',
        identity: `byok:${digest(connection.ciphertext)}`,
        ciphertext: sealVault(
          connectionEnvironment(scope.deployment, values),
          this.options.vaultKey,
          this.context(scope),
        ),
      };
    } else if (this.options.injected) {
      // An explicitly injected adapter is a trusted internal integration boundary.
      // Fixture adapters have no provider secrets. Real custom adapters must supply
      // a stable revision identity and preserve their own original credentials.
      row = {
        kind: 'injected',
        identity: `injected:${digest([this.options.injectedIdentity ?? 'fixture', scope.deployment.providerId])}`,
        ciphertext: null,
      };
    } else {
      const env = snapshotCredentialEnvironment(scope.deployment, this.options.env);
      row = {
        kind: 'managed',
        identity: `managed:${digest(env)}`,
        ciphertext: sealVault(env, this.options.vaultKey, this.context(scope)),
      };
    }
    const saved = (
      await client.query<CredentialRow>(
        `INSERT INTO mr_job_credentials(job_id,workspace_id,deployment_id,kind,identity,ciphertext) VALUES($1,$2,$3,$4,$5,$6)
      ON CONFLICT(job_id,deployment_id) DO UPDATE SET identity=mr_job_credentials.identity
      WHERE mr_job_credentials.workspace_id=EXCLUDED.workspace_id RETURNING identity,kind,ciphertext`,
        [
          scope.jobId,
          scope.workspaceId,
          scope.deployment.id,
          row.kind,
          row.identity,
          row.ciphertext,
        ],
      )
    ).rows[0];
    if (!saved || saved.identity !== row.identity) throw denied();
    return saved.identity;
  }
  /** The caller inserted the matching attempt intent. Only the admission snapshot may be bound. */
  async freeze(client: PoolClient, scope: AttemptCredentialScope): Promise<string> {
    let saved = (
      await client.query<CredentialRow>(
        'SELECT identity,kind,ciphertext FROM mr_job_credentials WHERE job_id=$1 AND workspace_id=$2 AND deployment_id=$3 FOR SHARE',
        [scope.jobId, scope.workspaceId, scope.deployment.id],
      )
    ).rows[0];
    // Synthetic injected fixtures can safely acquire a missing legacy binding;
    // live legacy accounts cannot be reconstructed from whichever key is newest.
    if (!saved && this.options.injected && scope.billing !== 'byok') {
      await this.freezeAdmission(client, scope);
      saved = (
        await client.query<CredentialRow>(
          'SELECT identity,kind,ciphertext FROM mr_job_credentials WHERE job_id=$1 AND workspace_id=$2 AND deployment_id=$3 FOR SHARE',
          [scope.jobId, scope.workspaceId, scope.deployment.id],
        )
      ).rows[0];
    }
    if (!saved) throw denied();
    const bound = (
      await client.query(
        `INSERT INTO mr_attempt_credentials(job_id,attempt_number,workspace_id,deployment_id,identity) VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(job_id,attempt_number) DO UPDATE SET identity=mr_attempt_credentials.identity
      WHERE mr_attempt_credentials.workspace_id=EXCLUDED.workspace_id AND mr_attempt_credentials.deployment_id=EXCLUDED.deployment_id RETURNING identity`,
        [scope.jobId, scope.attempt, scope.workspaceId, scope.deployment.id, saved.identity],
      )
    ).rows[0];
    if (bound?.identity !== saved.identity) throw denied();
    return saved.identity;
  }

  /** Read a private revision fence without decrypting credentials. */
  async identity(
    scope: AttemptCredentialScope,
    client: Pick<PoolClient, 'query'> | Pool = this.pool,
  ): Promise<string | null> {
    return (
      (
        await client.query<{ identity: string }>(
          `SELECT c.identity FROM mr_attempt_credentials a JOIN mr_job_credentials c
      ON c.job_id=a.job_id AND c.workspace_id=a.workspace_id AND c.deployment_id=a.deployment_id AND c.identity=a.identity
      WHERE a.job_id=$1 AND a.attempt_number=$2 AND a.workspace_id=$3 AND a.deployment_id=$4`,
          [scope.jobId, scope.attempt, scope.workspaceId, scope.deployment.id],
        )
      ).rows[0]?.identity ?? null
    );
  }
  private readStoredEnv(scope: AttemptCredentialScope, row: CredentialRow): NodeJS.ProcessEnv {
    if (!row.ciphertext) throw denied();
    const frozenEnv = openVault<NodeJS.ProcessEnv>(
      row.ciphertext,
      this.options.vaultKey,
      this.context(scope),
    );
    return recoverLegacyAlibabaSnapshotEnv(scope.deployment, frozenEnv, this.options.env);
  }
  /** Original admitted credentials for an eligible fallback before its attempt exists. */
  async readAdmission(
    scope: AttemptCredentialScope,
  ): Promise<{ identity: string; kind: CredentialRow['kind']; env: NodeJS.ProcessEnv }> {
    const row = (
      await this.pool.query<CredentialRow>(
        'SELECT identity,kind,ciphertext FROM mr_job_credentials WHERE job_id=$1 AND workspace_id=$2 AND deployment_id=$3',
        [scope.jobId, scope.workspaceId, scope.deployment.id],
      )
    ).rows[0];
    if (!row) throw denied();
    if (row.kind === 'injected') {
      if (
        !this.options.injected ||
        row.identity !==
          `injected:${digest([this.options.injectedIdentity ?? 'fixture', scope.deployment.providerId])}`
      )
        throw denied();
      return { ...row, env: {} as NodeJS.ProcessEnv };
    }
    return {
      identity: row.identity,
      kind: row.kind,
      env: this.readStoredEnv(scope, row),
    };
  }
  async read(
    scope: AttemptCredentialScope,
    client: Pick<PoolClient, 'query'> | Pool = this.pool,
  ): Promise<{
    identity: string;
    kind: CredentialRow['kind'];
    env: NodeJS.ProcessEnv;
  }> {
    const row = (
      await client.query<CredentialRow>(
        'SELECT c.identity,c.kind,c.ciphertext FROM mr_attempt_credentials a JOIN mr_job_credentials c ON c.job_id=a.job_id AND c.workspace_id=a.workspace_id AND c.deployment_id=a.deployment_id AND c.identity=a.identity WHERE a.job_id=$1 AND a.attempt_number=$2 AND a.workspace_id=$3 AND a.deployment_id=$4',
        [scope.jobId, scope.attempt, scope.workspaceId, scope.deployment.id],
      )
    ).rows[0];
    if (!row) throw denied();
    if (row.kind === 'injected') {
      if (
        !this.options.injected ||
        row.identity !==
          `injected:${digest([this.options.injectedIdentity ?? 'fixture', scope.deployment.providerId])}`
      )
        throw denied();
      return { ...row, env: {} as NodeJS.ProcessEnv };
    }
    return {
      identity: row.identity,
      kind: row.kind,
      env: this.readStoredEnv(scope, row),
    };
  }
}
