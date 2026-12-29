'use client';

import { memo, useEffect, useRef, useState, type ComponentProps } from 'react';
import {
  operationLabels,
  routeDurationsForOperation,
  routeResolutionsForOperation,
  type Catalog,
  type Model,
  type Operation,
  type Route,
} from '@media-router/contracts';
import { getGenerationDefinition } from '@media-router/contracts/generation';
import { ProviderIcon, ModelIcon } from './brand-icons';
import {
  computeControlRouteCompatibility,
  getPlaygroundFields,
  type ArgumentName,
} from './playground-fields';
import { formatRouteLabel, routeIdentity } from './route-identity';
import { Icon } from './ui';
import styles from './playground-studio.module.css';

const tasks: Record<Operation, [string, ComponentProps<typeof Icon>['name'], string]> = {
  'text-to-image': ['Text to image', 'spark', 'Describe a scene to create an image from scratch.'],
  'image-edit': [
    'Edit image',
    'layers',
    'Describe what to change in the source image and what to keep.',
  ],
  'image-upscale': ['Upscale', 'external', 'Increase the resolution of a source image.'],
  'background-remove': [
    'Remove background',
    'layers',
    'Isolate a subject on a transparent background.',
  ],
  'text-to-video': [
    'From text',
    'spark',
    'Describe a scene, camera movement and action to create a video.',
  ],
  'image-to-video': [
    'From image',
    'play',
    'Animate a still image. A frame guides how the scene looks.',
  ],
  'reference-to-video': [
    'References',
    'layers',
    'Use reference media to guide the appearance, style or motion of a new video.',
  ],
  'video-edit': ['Edit', 'grid', 'Change an existing video, for example by relighting a scene.'],
  'video-extend': ['Extend', 'plus', 'Continue the action beyond the end of an existing clip.'],
  'code-to-video': [
    'Blender scene',
    'code',
    'A model writes a Blender scene, or you bring your own script. OpenGen renders it on a GPU.',
  ],
  'text-to-audio': [
    'Text to audio',
    'activity',
    'Describe dialogue, music, ambience or sound effects. Each request produces one mixed audio track.',
  ],
  'voice-design': [
    'Design voice',
    'spark',
    'Describe a new voice and enter the words it should speak.',
  ],
  'voice-cloning': [
    'Clone voice',
    'activity',
    'Attach authorized voice samples and enter the new script. Only use a voice you have permission to reproduce.',
  ],
  'text-to-dialogue': [
    'Dialogue',
    'activity',
    'Write one line per turn beginning with a voice name. Use up to ten standard voices and 2,000 spoken characters.',
  ],
  'image-to-audio': [
    'From image',
    'grid',
    'Attach one image and describe the sounds you want to hear.',
  ],
  'video-dubbing': [
    'Dub video',
    'play',
    'Upload a 4–360 second MP4 or MOV and enter a script. Returns synchronized audio for your video.',
  ],
  'video-translation': [
    'Translate',
    'play',
    'Upload a 4–360 second MP4 or MOV with English or Chinese speech and select a target language. Returns a dubbed video and audio.',
  ],
  'audio-separation': [
    'Split stems',
    'layers',
    'Upload a 2–360 second WAV or MP3. Split the mix into separate tracks such as vocals, effects and music.',
  ],
  'text-to-speech': ['Text to speech', 'activity', 'Turn a written script into spoken audio.'],
  'text-to-3d': [
    'Text to 3D',
    'box',
    'Describe an object or character to generate a downloadable .glb 3D mesh.',
  ],
  'image-to-3d': [
    'Image to 3D',
    'box',
    'Convert one or more reference images (up to 8 multi-view angles) into a .glb 3D mesh.',
  ],
  '3d-retexture': [
    'Retexture',
    'layers',
    'Apply new PBR materials or styles onto an existing .glb 3D mesh.',
  ],
  '3d-rig': ['Auto-rig', 'box', 'Generate a skeletal rig for an existing character .glb 3D mesh.'],
  'world-session': [
    'Interactive world',
    'globe',
    'Launch a bounded real-time streaming world session you can explore live.',
  ],
};

type Props = {
  catalog: Catalog;
  model: Model;
  routes: Route[];
  routeId?: string;
  operations: Operation[];
  value: Operation;
  onChange: (operation: Operation) => void;
};

function times(values: number[]) {
  const ranges: number[][] = [];
  for (const n of [...new Set(values)].sort((a, b) => a - b)) {
    const last = ranges.at(-1);
    if (last && last[1]! + 1 === n) last[1] = n;
    else ranges.push([n, n]);
  }
  return ranges.map(([a, b]) => (a === b ? String(a) : String(a) + '–' + b)).join(', ');
}

function operationFacts(model: Model, operation: Operation, route: Route) {
  const def = getGenerationDefinition(model.id, operation)!;
  const caps = def.capabilities;
  const fields = getPlaygroundFields(model.id, operation, route);
  const compat = computeControlRouteCompatibility({ modelId: model.id, operation, route });
  const field = (name: ArgumentName) =>
    fields.find((item) => item.name === name && compat.byField[name]?.supportedCount);
  const inputs: string[] = [],
    optional: string[] = [],
    details: [string, string][] = [];
  const image = operation === 'image-to-video',
    preview = model.id === 'kling/kling-4.5-preview';
  const strict = preview && ['kling', 'replicate'].includes(route.adapter ?? '');
  const seedance =
    model.id.startsWith('bytedance/seedance-2.5') || model.id === 'bytedance/seedance-2.6';
  if (image)
    inputs.push(
      caps.frames.lastOnly && !strict && field('lastFrame') ? 'First or last frame' : 'First frame',
    );
  if (operation === 'voice-design') inputs.push('Voice description');
  if (operation === 'video-translation') inputs.push('Target language');
  if (operation === 'voice-cloning' || operation === 'audio-separation')
    inputs.push('Audio reference');
  if (operation === 'image-to-audio') inputs.push('Image');
  if (field('sourceVideo')) inputs.push('Source video');
  if (field('sourceMesh')) inputs.push('Source .glb mesh');
  if (operation === 'reference-to-video')
    inputs.push(field('elements') ? 'Reference media or a subject element' : 'Reference media');
  if (operation === 'image-to-3d') inputs.push('Reference image(s)');
  if (['image-upscale', 'image-edit', 'background-remove'].includes(operation))
    inputs.push('Source image');
  const prompt = field('prompt');
  if (prompt) {
    const required =
      def.promptRequired || prompt.required || strict || (seedance && route.adapter === 'pika');
    (required ? inputs : optional).push(operation === 'text-to-speech' ? 'Script' : 'Prompt');
  }
  if (operation === 'reference-to-video' && field('firstFrame')) optional.push('First frame');
  if (field('lastFrame') && image) optional.push('Ending frame');
  if (field('references')) {
    const imageOnly = model.id === 'google/nano-banana-3' && route.adapter !== 'fal';
    const refs = caps.references.types
      .filter((t) => !imageOnly || t === 'image')
      .map((type) => {
        const max =
          model.id === 'google/nano-banana-3' && type !== 'image'
            ? 1
            : caps.references.maximum[type];
        return (
          (type === 'document' ? 'PDF' : type === 'mesh' ? '.glb mesh' : type) +
          (max ? ' × ' + max : '')
        );
      });
    if (refs.length)
      details.push([
        'References',
        refs.join(model.id === 'bytedance/seed-audio-1.5' ? ' or ' : ' · '),
      ]);
  }
  for (const [k, label] of [
    ['mask', 'PNG mask'],
    ['targetAudio', 'Target audio'],
    ['voice', 'Voice'],
    ['speed', 'Speaking speed'],
    ['shots', 'Shot list'],
    ['keyframes', caps.frames.timed ? 'Timed keyframes' : 'Keyframes'],
    ['systemPrompt', 'Style instructions'],
    ['negativePrompt', 'Negative prompt'],
  ] as const)
    if (field(k) && !field(k)?.required) optional.push(label);
  const maxCount = field('count')?.maximum ?? 1;
  const result =
    operation === 'video-translation'
      ? 'Dubbed video and audio'
      : operation === 'audio-separation'
        ? 'Separate audio tracks'
        : model.modality === 'audio'
          ? operation === 'text-to-audio' ||
            operation === 'image-to-audio' ||
            operation === 'video-dubbing'
            ? 'Audio track'
            : 'Speech recording'
          : model.modality === 'video'
            ? 'Video clip'
            : model.modality === '3d'
              ? '3D mesh (.glb)'
              : model.modality === 'world'
                ? 'Interactive live world stream'
                : operation === 'background-remove'
                  ? 'Transparent image'
                  : maxCount > 1
                    ? '1–' + maxCount + ' images'
                    : 'Image';
  const outputs: [string, string][] = [['Result', result]];
  const resolutions = routeResolutionsForOperation(route, operation);
  if (field('resolution')) outputs.push(['Resolution', resolutions.join(' · ') || 'From source']);
  if (field('scale'))
    outputs.push(['Scale', field('scale')!.minimum + '–' + field('scale')!.maximum + '×']);
  const duration = field('duration'),
    seconds = routeDurationsForOperation(route, operation);
  if (duration && seconds.length) {
    const interval =
      model.id === 'minimax/h3-max' && route.adapter === 'fal' ? '0.92–15' : times(seconds);
    const automatic =
      duration.durationConstraint?.supportsAuto &&
      !(preview && ['replicate', 'pika'].includes(route.adapter ?? '')) &&
      !(seedance && route.adapter === 'pika' && operation === 'video-extend');
    outputs.push(['Duration', interval + ' sec' + (automatic ? ' · Auto' : '')]);
  } else if (operation === 'video-edit') outputs.push(['Duration', 'From source video']);
  const ratios = field('aspectRatio')?.choices;
  if (ratios?.length) {
    const values =
      image && seedance
        ? route.adapter === 'runway'
          ? ratios.filter((x) => x !== 'auto')
          : ['source']
        : ratios;
    outputs.push([
      'Aspect ratio',
      values.map((x) => (x === 'source' ? 'Match source' : x)).join(' · '),
    ]);
  }
  if (model.modality === 'video' && caps.audio === 'always-on') outputs.push(['Sound', 'Included']);
  else if (model.modality === 'video' && field('audio') && caps.audio === 'switchable')
    outputs.push(['Sound', 'On or off']);
  if (operation === 'world-session' && caps.session) {
    outputs.push([
      'Session cap',
      `${caps.session.minBillableSeconds}–${caps.session.maxDurationSeconds} sec (default ${caps.session.defaultMaxDurationSeconds}s)`,
    ]);
  }
  const formats = field('outputFormat')?.choices;
  if (formats?.length) outputs.push(['Format', formats.join(' · ').toUpperCase()]);
  return { inputs, optional, details, outputs };
}

function OperationHelp({
  operation,
  context,
  close,
}: {
  operation: Operation;
  context: Props;
  close: () => void;
}) {
  const { routes, catalog, model, routeId } = context;
  const available = routes.filter((r) => r.operations.includes(operation));
  const pinned = routes.find((r) => r.id === routeId);
  const match =
    available.find((r) => r.id === routeId) ??
    available.find((r) => r.deploymentId === pinned?.deploymentId);
  const [route, set] = useState(match ?? available[0]!);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const provider = catalog.deployments.find((d) => d.id === route.deploymentId)?.providerId;
  const facts = operationFacts(model, operation, route);
  return (
    <dialog
      ref={ref}
      className={styles.modal}
      aria-label={operationLabels[operation]}
      onCancel={close}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
    >
      <header>
        <h2>{operationLabels[operation]}</h2>
        <button type="button" aria-label="Close operation help" onClick={close}>
          <Icon name="close" />
        </button>
      </header>
      <div className={styles.body}>
        <strong className={styles.provider}>
          <ModelIcon modelId={model.id} />
          {model.name}
        </strong>
        <p>{tasks[operation][2]}</p>
        <label className={styles.provider}>
          Provider {provider && <ProviderIcon providerId={provider} size={17} />}
          <select
            aria-label="Provider for operation help"
            value={route.id}
            onChange={(e) => set(available.find((x) => x.id === e.target.value)!)}
          >
            {available.map((r) => (
              <option key={r.id} value={r.id}>
                {formatRouteLabel(routeIdentity(catalog, r, operation, routes))}
              </option>
            ))}
          </select>
        </label>
        {pinned && !match && (
          <p>
            The current endpoint does not offer this task. Showing another provider for comparison.
          </p>
        )}
        <h3>Inputs</h3>
        <dl>
          <dt>Start with</dt>
          <dd>{facts.inputs.join(' · ')}</dd>
          {facts.details.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
          {facts.optional.length > 0 && (
            <>
              <dt>Optional</dt>
              <dd>{facts.optional.join(' · ')}</dd>
            </>
          )}
        </dl>
        <h3>Output</h3>
        <dl>
          {facts.outputs.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <p>
          Checking a provider here leaves your draft unchanged. Some settings depend on the
          combination of inputs.
        </p>
      </div>
    </dialog>
  );
}

export const PlaygroundOperationSelector = memo(function PlaygroundOperationSelector(props: Props) {
  const [help, setHelp] = useState<Operation | null>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const { operations, value, onChange } = props;
  return (
    <div
      role="group"
      aria-label="Operation"
      data-value={value}
      className={styles.tasks}
      data-count={operations.length}
      data-audio={props.model.modality === 'audio'}
    >
      {operations.map((op) => (
        <div key={op} data-active={op === value}>
          <button
            type="button"
            className={op === value ? 'ph-no-deadclick' : undefined}
            title={operationLabels[op]}
            aria-pressed={op === value}
            data-operation={op}
            data-early-click
            onClick={() => {
              if (op !== value) onChange(op);
            }}
          >
            <Icon name={tasks[op][1]} size={16} />
            {tasks[op][0]}
          </button>
          <button
            type="button"
            data-operation-help={op}
            data-early-click="open"
            title={'Inputs and output for ' + operationLabels[op]}
            aria-label={'Inputs and output for ' + operationLabels[op]}
            aria-haspopup="dialog"
            onClick={(e) => {
              trigger.current = e.currentTarget;
              setHelp(op);
            }}
          >
            <span>?</span>
          </button>
        </div>
      ))}
      {help && (
        <OperationHelp
          operation={help}
          context={props}
          close={() => {
            setHelp(null);
            requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
          }}
        />
      )}
    </div>
  );
});
