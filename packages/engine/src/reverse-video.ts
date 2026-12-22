import type { Pool } from 'pg';
import type {
  GenerateInput,
  MediaAssetRef,
  RenderCompositionRequest,
  ReverseVideoPolicy,
} from '@media-router/contracts';
import { collectGenerationAssets, reverseVideoPolicy } from '@media-router/contracts/generation';

type DB = Pick<Pool, 'query'>;
type Origin = { key: string; media_type: string | null; policy: ReverseVideoPolicy | null };

// Import and prepare-clip outputs have no generation parent. Only the job_output
// registration path records both a job and an output index. Never infer provenance
// from the file name, prompt, client tags, or a claimed "generated" flag.
async function origins(db: DB, workspaceId: string, refs: MediaAssetRef[]) {
  const keys = refs.flatMap((r) => ('assetKey' in r ? [r.assetKey] : []));
  const ids = refs.flatMap((r) => ('jobId' in r ? [r.jobId] : []));
  if (!refs.length) return new Map<string, Origin>();
  const { rows } = await db.query<Origin>(
    `SELECT 'asset:' || a.asset_key AS key, a.media_type, j.input->'reverseVideo' AS policy
       FROM mr_owned_assets a
       LEFT JOIN mr_jobs j ON j.workspace_id=a.workspace_id AND j.id=a.source_job_id
         AND a.source_output_index IS NOT NULL AND j.status='succeeded'
       WHERE a.workspace_id=$1 AND a.state='ready' AND a.asset_key=ANY($2::text[])
     UNION ALL
     SELECT 'job:' || id::text, NULL, input->'reverseVideo'
       FROM mr_jobs WHERE workspace_id=$1 AND status='succeeded' AND id=ANY($3::uuid[])`,
    [workspaceId, keys, ids],
  );
  return new Map(rows.map((row) => [row.key, row]));
}

// A mixed-origin generation must not silently become a clean input later in the chain.
function generatedHere(origin: Origin | undefined, policy: ReverseVideoPolicy) {
  const parent = origin?.policy;
  return (
    parent?.project === policy.project &&
    (parent.reuseVisuals ?? []).every((key) => policy.reuseVisuals?.includes(key)) &&
    (parent.reuseAudio ?? []).every((key) => policy.reuseAudio?.includes(key))
  );
}

export async function generationReuseIssue(db: DB, workspaceId: string, request: GenerateInput) {
  const policy = reverseVideoPolicy(request);
  if (!policy) return;
  const refs = collectGenerationAssets(request.input);
  const lookup = await origins(
    db,
    workspaceId,
    refs.map(({ asset }) => ({ assetKey: asset.assetKey! })),
  );
  for (const { asset, type, path } of refs) {
    const key = asset.assetKey!;
    const origin = lookup.get('asset:' + key);
    if (!origin?.media_type?.startsWith(type + '/'))
      return 'Reverse Video requires a ready workspace asset of the correct type for ' + path + '.';
    if (generatedHere(origin, policy)) continue;
    const visual = policy.reuseVisuals?.includes(key);
    const audio = policy.reuseAudio?.includes(key);
    // A provider can consume the embedded audio of a video even with output audio disabled.
    if (type === 'video' && visual && !audio)
      return 'For visual-only reuse, render the clip with volume 0 or use an approved extracted still. A video reference can also include sound.';
    if (type === 'audio' ? audio : visual) continue;
    return (
      'Reverse Video regenerates ' +
      (type === 'audio' ? 'audio' : 'visuals') +
      ' by default. Use a job_output asset generated in this project for ' +
      path +
      ' or explicitly approve this asset for reuse.'
    );
  }
}

export async function renderReuseIssue(
  db: DB,
  workspaceId: string,
  request: RenderCompositionRequest,
) {
  const tracks = request.audioTracks ?? [];
  const lookup = await origins(
    db,
    workspaceId,
    [...request.clips, ...tracks].map((x) => x.asset),
  );
  // If a client omits the render policy, a tagged generation still carries its
  // project into assembly. Reuse permissions are never inherited implicitly.
  const project = [...lookup.values()].find((v) => v.policy)?.policy?.project;
  const policy: ReverseVideoPolicy | undefined =
    request.reverseVideo ?? (project ? { project } : undefined);
  if (!policy) return;
  for (const item of [...request.clips, ...tracks]) {
    const ref = item.asset;
    const origin = lookup.get(
      'assetKey' in ref ? 'asset:' + ref.assetKey : 'job:' + ref.jobId.toLowerCase(),
    );
    if (generatedHere(origin, policy)) continue;
    if (!('assetKey' in ref) || !origin)
      return 'Use a generated output from the same Reverse Video project or register an explicitly approved private asset.';
    const key = ref.assetKey;
    if (tracks.includes(item) || origin.media_type?.startsWith('audio/')) {
      if (!policy.reuseAudio?.includes(key))
        return 'Original audio requires explicit reuseAudio approval.';
    } else {
      if (!policy.reuseVisuals?.includes(key))
        return 'Original visuals require explicit reuseVisuals approval.';
      if (
        origin.media_type?.startsWith('video/') &&
        item.volume !== 0 &&
        !policy.reuseAudio?.includes(key)
      )
        return 'Set volume to 0 on reused video clips unless the user explicitly requested their audio too.';
    }
  }
}
