import { audioTaskExample, audioTaskLabels, isAudioTask } from '@media-router/contracts';
import type { GenerateInput, Operation } from '@media-router/contracts';
import {
  generationRequestDefaults,
  getGenerationDefinition,
} from '@media-router/contracts/generation';
import { codeVideoExamples } from './code-video-examples';

export type PlaygroundExampleMediaKind = 'image' | 'video' | 'audio' | '3d';

export type PlaygroundExampleEntry = {
  title: string;
  settings: string;
  input: GenerateInput['input'];
  reference?: {
    src: string;
    alt: string;
    role: string;
    kind?: PlaygroundExampleMediaKind;
  };
  result?: {
    src: string;
    thumbnail?: string;
    /** Verified ISO-8601 generation/publication date (`YYYY-MM-DD` or RFC-3339 with timezone). */
    publishedAt?: string;
    description: string;
    kind?: PlaygroundExampleMediaKind;
  };
  source?: { label: string; url: string };
  badgeLabel?: string;
  /** Optional explicit license or non-commercial attribution notice for the model/example. */
  license?: string;
  notes: string;
};

const cookbookRevision = 'd310dfa05d20fb653caa9c1c4b89ac1a4aeeeae4';
const gptSource = `https://github.com/openai/openai-cookbook/blob/${cookbookRevision}/examples/multimodal/image-gen-models-prompting-guide.ipynb`;
const billboardInput = `https://raw.githubusercontent.com/openai/openai-cookbook/${cookbookRevision}/images/output_images/billboard_gpt-image-2.png`;
const winterPrompt = 'Make it look like a winter evening with snowfall.';
const wanPrompt =
  'Gently move the camera toward the billboard while the surrounding trees sway in a light breeze. Preserve the image composition and billboard lettering.';

export const playgroundExamples: Partial<Record<`${string}:${Operation}`, PlaygroundExampleEntry>> =
  {
    ...codeVideoExamples,
    // === Video Families ===
    'bytedance/seedance-2.6:text-to-video': {
      title: 'Wooden sailboat on alpine lake at sunrise',
      settings: '720p · 4 seconds · 16:9 · Audio on',
      input: {
        prompt:
          'A small wooden sailboat gliding smoothly across a calm alpine lake at golden sunrise, soft mist rising over mirror-like water, gentle lapping waves and distant morning birdsong, steady cinematic wide shot.',
        resolution: '720p',
        duration: 4,
        aspectRatio: '16:9',
        audio: true,
        count: 1,
      },
      result: {
        src: '/playground-examples/seedance-2-6-sailboat.mp4',
        thumbnail: '/playground-examples/seedance-2-6-sailboat.webp',
        publishedAt: '2026-12-19',
        description:
          'Verified Seedance 2.6 720p 4-second video with native audio of a wooden sailboat gliding across a calm alpine lake at golden sunrise',
        kind: 'video',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen preview generated via byteplus-modelark-ap-southeast-1/bytedance-seedance-2.6 (2026-12-19).',
    },
    'bytedance/seedance-2.6:image-to-video': {
      title: 'Blank canvas to botanical shopfront',
      settings: '720p · 15 seconds · Source aspect · First + last frame · Audio on',
      input: {
        prompt:
          'Use @Image1 as the exact opening frame and @Image2 as the exact closing frame. Create one continuous 15-second transformation moving from the blank watercolor sketchbook on the sunlit wooden table into the real three-dimensional sunlit European corner botanical shopfront, keeping the camera axis, daylight warmth, and spatial balance continuous throughout.\n\nSTYLE AND CONTINUITY: Photorealistic editorial 35mm film look transitioning naturally from tactile cotton watercolor paper and graphite into real weathered stone, sage-green painted timber, clear glass reflections, terracotta pots, trailing ivy, and white hydrangeas matching @Image2 exactly. No sudden white flash, no dissolve jump, no invented shop signage or readable lettering.\n\n[0–3 SECONDS] Opening locked directly on @Image1. Warm afternoon window light holds steady across the empty heavy-grain paper as crisp graphite pencil lines sketch themselves swiftly and legibly across the sketchbook spread, tracing the exact arched doorway, sage-green window mullions, cobbled lane edge, and flower pots of @Image2.\n\n[3–7 SECONDS] Translucent washes of sage green, warm sandstone ochre, terracotta orange, and deep emerald leaf green bloom organically along the graphite contours while preserving real cotton paper fiber texture. The camera begins a slow, steady forward push-in toward the center of the drawing as subtle parallax depth separates the arched window frame from the sunlit hydrangea blooms.\n\n[7–12 SECONDS] Painted paper fibers transform smoothly into physical timber grain, reflective glass panes, porous terracotta clay, and sunlit living leaves. Flat watercolor shadows deepen into volumetric afternoon sunlight and warm interior lamp glow as the camera glides seamlessly across the sketchbook edge directly into real cobbled street space.\n\n[12–15 SECONDS] The push-in eases into a rock-steady hold matching the exact framing, lighting, stonework, potted plants, and white hydrangeas of @Image2. A faint afternoon breeze stirs the trailing ivy beside the arch while warm interior bulbs glow softly through the glass through the final frame.\n\nAUDIO: Crisp graphite scratching on heavy cotton paper, transitioning into soft wet brush strokes, then opening naturally into gentle wooden creaks, quiet sunlit courtyard breeze, and faint rustling leaves. No music, no voiceover, no text overlays, no watermarks.',
        resolution: '720p',
        duration: 15,
        audio: true,
        count: 1,
      },
      source: {
        label: 'flaqai Seedance Prompt Library',
        url: 'https://github.com/flaqai/awesome_seedance_2_5/blob/ef5a6b8d62cb58f9c6137637d1f650e8758a95fe/prompts/prompt-library.md#L348-L363',
      },
      notes:
        'Detailed 15-second first-and-last-frame starter for Seedance 2.6 (720p, 1080p, or 4K). Attach your own opening (@Image1 first frame) and closing (@Image2 last frame) images before generating.',
    },
    'bytedance/seedance-2.6:reference-to-video': {
      title: 'Clockwork courier in the floating garden',
      settings: '720p · 20 seconds · 16:9 · 3 image refs · Audio on',
      input: {
        prompt:
          "A 20-second stylized 3D animated adventure film reveal with tactile hand-painted brushwork textures, warm dawn volumetric light, grounded physical weight, and continuous spatial geography.\n\nASSET BINDING:\n@Image1 defines the sole protagonist: the small original courier character in a warm terracotta ceramic-toned duffle coat, round brass-rimmed explorer helmet with clear goggles resting on the brow, sturdy square tan canvas backpack with rolled blanket, dark boots, and flowing cobalt-blue woven scarf.\n@Image2 defines the floating terraced sandstone sky-garden suspended above sunlit morning clouds, weathered timber-and-hemp rope bridge spanning the misty chasm, mossy stonework, glowing lantern pavilion, and distant waterfalls.\n@Image3 defines the luminous faceted amber botanical crystal clusters with delicate golden veins and the ornate circular carved stone sun-gate fitted with interlocking brushed-brass petal shutters.\n\n[0–4 SECONDS] Wide establishing shot of the floating terraced sky-garden from @Image2 bathed in golden sunrise mist. The courier from @Image1 steps onto the sunlit left stone terrace, adjusts the square canvas backpack straps, and looks across the swaying rope bridge as the cobalt scarf streams rightward in the mountain breeze.\n\n[4–9 SECONDS] Smooth lateral side-tracking shot following the courier at a lively, grounded jog across the weathered timber rope bridge from @Image2. Each wooden plank dips subtly under believable boot weight, hemp ropes creak taut, and sunlit cloud wisps drift slowly through the misty gorge below.\n\n[9–14 SECONDS] Reaching the far mossy terrace, the courier approaches the glowing amber crystal cluster from @Image3 set into the carved stone ledge. Reaching up gently, the courier touches the central crystal; three small luminous amber seed motes lift in a clean rising arc, chime warmly, and settle softly into the satchel while golden light ripples along the stone carvings.\n\n[14–17 SECONDS] The camera glides smoothly right toward the circular carved stone doorway from @Image3. Responding to the warm amber pulse, the interlocking brushed-brass sun petals rotate and unfold smoothly outward in concentric mechanical motion, revealing a glowing warm passage inside the terrace arch.\n\n[17–20 SECONDS] The courier pauses at the open brass threshold, tilting the helmeted head upward in quiet wonder as the cobalt scarf flutters gently. The camera pulls back and rises slightly into a sweeping sunlit reveal of the entire floating sky-garden, holding steady through the final frame.\n\nCONSTRAINTS AND AUDIO: Strictly preserve the courier's exact face, helmet, terracotta coat, backpack, and cobalt scarf from @Image1, the world layout from @Image2, and the amber crystals and brass sun-gate from @Image3. Natural boot footsteps on stone and wood planks, rope creaks, three ascending crystalline chimes, heavy brass gear resonance, crisp dawn mountain wind, and a restrained warm acoustic marimba-and-strings motif. No other characters, no game HUD, no UI text, no subtitles, no watermarks.",
        resolution: '720p',
        duration: 20,
        aspectRatio: '16:9',
        audio: true,
        count: 1,
      },
      source: {
        label: 'flaqai Advanced Seedance Workflows',
        url: 'https://github.com/flaqai/awesome_seedance_2_5/blob/ef5a6b8d62cb58f9c6137637d1f650e8758a95fe/prompts/advanced-workflows.en.md#L139-L151',
      },
      notes:
        'Detailed 20-second omni-reference starter for Seedance 2.6 (supports up to 30 images, 10 videos, and 10 audio clips; 50 combined). Attach your character (@Image1), world (@Image2), and prop (@Image3) references before generating.',
    },
    'bytedance/seedance-2.6:video-edit': {
      title: 'Lantern twilight on the alpine lake',
      settings: 'Source duration · Source aspect · Audio on',
      input: {
        prompt:
          "[Edit Goal]\nEdit @Video1 across its full duration. Change only the time of day, illumination, and atmospheric mood — transform the sunlit morning alpine lake into serene blue-hour twilight with a warm glowing brass lantern near the sailboat's bow and distant floating paper sky lanterns drifting gently upward above the far forested shore.\n\n[Source Video Role]\n@Video1 is the sole editing master. It strictly defines the wooden sailboat hull, mast, rigging, cream canvas sail silhouette, exact forward gliding speed, water wake, mirror-like ripples, distant alpine mountain ridge, pine treeline, lens framing, and steady wide camera trajectory.\n\n[Edit Scope]\nShift the sky, mist, and distant peaks from golden sunrise to deep cobalt-indigo blue hour with a faint warm amber ribbon lingering low on the horizon. Place one small warm-lit brass deck lantern near the sailboat's bow casting physically consistent amber light onto the varnished timber deck, the lower fold of the white sail, and the immediately adjacent water ripples. Add sparse, softly glowing warm paper lanterns rising unhurriedly high above the far treeline, casting delicate shimmering vertical golden reflections across the calm dark water.\n\n[Content to Preserve]\nKeep the sailboat's exact structure, sail folds, heading, speed, wake geometry, waterline contact, mountain silhouette, shoreline contour, camera trajectory, exposure stability, and total clip duration 100% unchanged from @Video1.\n\n[Audio]\nPreserve the gentle lapping water and calm open-air lake ambience from @Video1; soften morning birdsong into tranquil twilight air and quiet hull ripples. No music, no crowds, no fireworks, no extra boats, no altered camera motion, no text, no subtitles, no watermarks.",
        aspectRatio: 'source',
        audio: true,
        count: 1,
      },
      source: {
        label: 'Seedance Editing & Extension Guide',
        url: 'https://github.com/gbeyrouti/seedance-prompting-claude-skill/blob/3a09dbdae5f7167fd48a7abff2c37704608c0ba2/seedance-25-prompting/references/editing-et-extension.md',
      },
      notes:
        'Structured Seedance 2.6 video-edit preset preserving source duration, camera path, and aspect ratio. Attach a 4–30s source video (@Video1) before generating.',
    },
    'bytedance/seedance-2.6:video-extend': {
      title: 'Rounding the pine headland at sunrise',
      settings: '12 seconds · Source aspect · Audio on',
      input: {
        prompt:
          "CONTINUATION START: @Video1 is the source video to extend forward. Begin seamlessly on the exact final frame of @Video1 with zero cut and zero first-frame jump. Strictly preserve the wooden sailboat's exact varnished hull proportions, mast, rigging, cream canvas sail, heading, forward gliding speed, soft mist rising over the mirror-like alpine lake, golden sunrise backlight, pine-forested mountain ridges, wide lens geometry, filmic color grade, and steady horizontal tracking pace.\n\n0–4 SECONDS: The wooden sailboat glides continuously forward across the glassy sunlit water as thin ribbons of morning mist part ahead, gradually revealing a dark rocky pine-covered headland entering from screen-right. Warm golden sunbeams skim across the calm lake surface, catching the trailing edge of the sail while the clean V-shaped wake trails uninterrupted behind the transom.\n\n4–8 SECONDS: Maintaining the same unhurried tracking velocity, the sailboat arcs gently past the shadowed pine headland into a sheltered sunlit cove. Along the quiet wooded far shore, a weathered timber boathouse and small rustic wooden jetty emerge softly through drifting mist; two white waterbirds glide gracefully low across the distant glassy water without disturbing the stillness.\n\n8–12 SECONDS: Entering the calmer cove air, the cream sail relaxes slightly while the hull drifts smoothly toward the sunlit timber jetty. Broad golden sunrise reflections shimmer softly across the calm dark water as the camera continues its level, unhurried glide and settles into a serene wide composition through the final frame.\n\nCONTINUITY AND AUDIO: Keep exactly one wooden sailboat with identical hull, mast, sail creases, and waterline reflections throughout. Seamlessly carry the gentle lapping hull waves, soft canvas flutter, and distant morning birdsong from @Video1, adding faint pine breeze as the boat clears the headland. No music swell, no narration.\n\nAVOID: First-frame jump, camera cut, sudden drone climb or orbit, duplicate sailboats, modern marinas or people appearing, changed sail color, speed ramp, weather jump, text, captions, or watermarks.",
        duration: 12,
        aspectRatio: 'source',
        audio: true,
        count: 1,
      },
      source: {
        label: 'Seedance Editing & Extension Guide',
        url: 'https://github.com/gbeyrouti/seedance-prompting-claude-skill/blob/3a09dbdae5f7167fd48a7abff2c37704608c0ba2/seedance-25-prompting/references/editing-et-extension.md',
      },
      notes:
        'Structured 12-second forward continuation preset for Seedance 2.6 video-extend (matches source aspect ratio). Attach a source video (@Video1) before generating.',
    },
    'bytedance/seedance-2.5:text-to-video': {
      title: 'Misty coastal cliff road at sunrise',
      settings: '720p · 5 seconds · 16:9 · Audio on',
      input: {
        prompt:
          'Slow cinematic tracking shot along a misty coastal cliff road at sunrise as ocean waves break below and warm light clears the morning fog.',
        resolution: '720p',
        duration: 5,
        aspectRatio: '16:9',
        audio: true,
        count: 1,
      },
      notes:
        'An original OpenGen starter prompt for Seedance 2.5. No preview clip is fabricated; load the settings and review before generating.',
    },
    'bytedance/seedance-2.5:image-to-video': {
      title: 'Time-coded sunset billboard push-in',
      settings: '480p · 5 seconds · Audio off · Draft-ready',
      input: {
        prompt:
          '0-2s: Gentle forward push-in toward the roadside billboard while evening traffic light trails glide past. 2-5s: Warm sunset clouds drift across the sky as pine branches sway softly.',
        firstFrame: { url: billboardInput },
        resolution: '480p',
        duration: 5,
        audio: false,
        count: 1,
      },
      reference: {
        src: '/playground-examples/billboard-sunset.webp',
        alt: 'A roadside shampoo billboard in warm sunset light',
        role: 'First frame',
        kind: 'image',
      },
      source: { label: 'OpenAI Cookbook reference image', url: gptSource },
      notes:
        'Uses time-coded beats from Seedance community workflows with an MIT-licensed reference frame.',
    },
    'bytedance/seedance-2.5-flash:text-to-video': {
      title: 'Time-coded night train crossing steel bridge',
      settings: '480p · 4 seconds · 16:9 · Audio off',
      input: {
        prompt:
          '0-2s: Wide establishing shot of a river valley at dusk with mist curling over steel trusses. 2-4s: An express passenger train glides smoothly across the bridge.',
        resolution: '480p',
        duration: 4,
        aspectRatio: '16:9',
        audio: false,
        count: 1,
      },
      result: {
        src: '/playground-examples/seedance-2-5-flash-bridge.mp4',
        thumbnail: '/playground-examples/seedance-2-5-flash-bridge.webp',
        publishedAt: '2026-12-07',
        description:
          'Verified Seedance 2.5 Flash 480p 4-second video of a misty steel truss river bridge at dusk',
        kind: 'video',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen preview generated via byteplus-modelark-ap-southeast-1/bytedance-seedance-2.5-flash (2026-12-07) using Seedance time-coded beat pacing.',
    },
    'bytedance/seedance-2.0:text-to-video': {
      title: 'Multi-beat watchmaker bench macro',
      settings: '720p · 5 seconds · 16:9 · Audio on',
      input: {
        prompt:
          '0-3s: Macro dolly-in over brass watch gears arranged on dark green leather under a warm desk lamp. 3-5s: Tweezers place the balance wheel cleanly into motion with soft mechanical ticks.',
        resolution: '720p',
        duration: 5,
        aspectRatio: '16:9',
        audio: true,
        count: 1,
      },
      notes:
        'Follows the Seedance One-Move Rule with time-coded beat transitions and subtle foley.',
    },
    'bytedance/seedance-2.0-fast:text-to-video': {
      title: 'Two-beat ceramic studio reveal',
      settings: '720p · 5 seconds · 16:9 · Audio on',
      input: {
        prompt:
          '0-2s: Slow lateral slide past sunlit shelving lined with matte stoneware vessels. 2-5s: Camera settles on a potter shaping a stoneware bowl on a spinning wheel.',
        resolution: '720p',
        duration: 5,
        aspectRatio: '16:9',
        audio: true,
        count: 1,
      },
      notes: 'Fast Seedance 2.0 preset tuned for crisp two-beat continuity.',
    },
    'bytedance/seedance-2.0-mini:text-to-video': {
      title: 'Rain-washed Tokyo crosswalk reflections',
      settings: '480p · 5 seconds · 16:9 · Audio on',
      input: {
        prompt:
          '0-3s: Low-angle static shot of wet asphalt reflecting warm amber and aqua shop signs. 3-5s: Two pedestrians with clear umbrellas walk smoothly through the frame.',
        resolution: '480p',
        duration: 5,
        aspectRatio: '16:9',
        audio: true,
        count: 1,
      },
      notes: 'Compact 480p starter preset for rapid Seedance 2.0 Mini prototyping.',
    },
    'bytedance/seedance-1.0-pro:text-to-video': {
      title: 'Desert sandstone arch wind drift',
      settings: '720p · 5 seconds · 16:9',
      input: {
        prompt:
          'Slow crane-up reveal over sculpted red sandstone arches at golden hour as fine desert sand drifts across the ridge in crisp sidelight.',
        resolution: '720p',
        duration: 5,
        aspectRatio: '16:9',
        count: 1,
      },
      notes: 'Uses a single continuous crane-up rig aligned with Seedance 1.0 Pro strengths.',
    },
    'bytedance/seedance-1.0-pro-fast:text-to-video': {
      title: 'Alpine gondola over morning pine ridge',
      settings: '720p · 5 seconds · 16:9',
      input: {
        prompt:
          'Steady tracking shot beside a crimson alpine gondola gliding silently above snow-dusted pine treetops in clear morning sunlight.',
        resolution: '720p',
        duration: 5,
        aspectRatio: '16:9',
        count: 1,
      },
      notes: 'Fast 720p tracking-shot preset for Seedance 1.0 Pro Fast.',
    },
    'kling/kling-4.5-preview:text-to-video': {
      title: 'Dusk commuter train crossing misty iron bridge',
      settings: '480p Draft -> 1080p final · 3 seconds · 16:9 · Native audio',
      input: {
        prompt:
          'Wide tracking shot of a commuter train gliding across a misty iron bridge at dusk, warm carriage windows reflecting off dark river ripples; low rhythmic rail clatter and distant harbor horn.',
        resolution: '480p',
        duration: 3,
        aspectRatio: '16:9',
        count: 1,
      },
      result: {
        src: '/playground-examples/kling-4-5-preview-bridge.mp4',
        thumbnail: '/playground-examples/kling-4-5-preview-bridge.webp',
        publishedAt: '2026-12-16',
        description:
          'Verified Kling 4.5 Preview 1080p draft-finalized 3-second native-audio video of a commuter train crossing a misty iron bridge at dusk',
        kind: 'video',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen preview generated via kling-ap-southeast-1/kling-kling-4.5-preview (2026-12-16) at 480p Draft Mode (3s, 16:9, watermark: false) and finalized to 1080p via draftJobId.',
    },
    'kling/kling-4.5-preview:image-to-video': {
      title: 'Sunset billboard camera push with native ambience',
      settings: '480p · 5 seconds · Source aspect · Native audio',
      input: {
        prompt:
          'Start on @image_1 and push slowly forward along the desert shoulder as warm sunset light deepens across the billboard, tall dry grass sways in the evening breeze, and distant highway wind hums softly.',
        firstFrame: { url: billboardInput },
        resolution: '480p',
        duration: 5,
        aspectRatio: 'source',
        count: 1,
      },
      reference: {
        src: '/playground-examples/billboard-sunset.webp',
        alt: 'A roadside shampoo billboard in warm sunset light',
        role: 'First frame (@image_1)',
        kind: 'image',
      },
      source: { label: 'OpenAI Cookbook reference image', url: gptSource },
      notes:
        'First-frame image-to-video starter for Kling 4.5 Preview at 480p Draft Mode using an MIT-licensed reference image.',
    },
    'kling/kling-4.0:text-to-video': {
      title: 'Lantern-lit stone alley after rain',
      settings: '720p · 5 seconds · 16:9 · Native audio',
      input: {
        prompt:
          'Steady cinematic dolly through a quiet lantern-lit stone alley just after rain, warm reflections shimmering across wet cobblestones with soft ambient rain.',
        resolution: '720p',
        duration: 5,
        aspectRatio: '16:9',
        count: 1,
      },
      notes:
        'An original OpenGen starter prompt for Kling 4.0 at 720p. No preview clip is fabricated; load the settings and review before generating.',
    },
    'kling/kling-4.0:reference-to-video': {
      title: '50mm orbital arc with @Element1 grounding',
      settings: '720p · 5 seconds · 16:9 · Native audio',
      input: {
        prompt:
          'Slow 180-degree orbital arc over 5 seconds around @Element1, 50mm lens, f/2.8, smooth golden hour rim light across trees and signage, natural ambient breeze.',
        elements: [
          {
            id: 'Element1',
            images: [{ url: billboardInput }],
          },
        ],
        resolution: '720p',
        duration: 5,
        aspectRatio: '16:9',
        count: 1,
      },
      reference: {
        src: '/playground-examples/billboard-sunset.webp',
        alt: 'A roadside shampoo billboard in warm sunset light',
        role: '@Element1 reference',
        kind: 'image',
      },
      source: { label: 'OpenAI Cookbook reference image', url: gptSource },
      notes:
        'Kling community cinematography preset using @Element1 object grounding with an MIT-licensed reference image.',
    },
    'kling/kling-4.0-flash:text-to-video': {
      title: '50mm slow dolly across greenhouse glass',
      settings: '720p · 4 seconds · 16:9 · Native audio',
      input: {
        prompt:
          'Slow dolly-in over 4 seconds, 50mm lens, crisp droplets clinging to warm greenhouse glass with lush fern fronds swaying gently behind, soft rain patter.',
        resolution: '720p',
        duration: 4,
        aspectRatio: '16:9',
        count: 1,
      },
      result: {
        src: '/playground-examples/kling-4-0-flash-greenhouse.mp4',
        thumbnail: '/playground-examples/kling-4-0-flash-greenhouse.webp',
        publishedAt: '2026-12-07',
        description:
          'Verified Kling 4.0 Flash 720p 4-second video of rain droplets on greenhouse glass with lush ferns swaying behind',
        kind: 'video',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen preview generated via fal (2026-12-07) using explicit lens focal length and rig speed.',
    },
    'alibaba/happy-horse-1.1:text-to-video': {
      title: 'Locked-off sunlit atelier window breeze',
      settings: '1080p · 5 seconds · 16:9 · Native audio',
      input: {
        prompt:
          'Locked-off static medium shot of sheer linen curtains billowing slowly beside an open timber window overlooking olive hills, warm late-afternoon light and gentle wind chime.',
        resolution: '1080p',
        duration: 5,
        aspectRatio: '16:9',
        count: 1,
      },
      notes: 'HappyHorse 1.1 starter preset with native 1080p audio-visual atmosphere.',
    },
    'meta/muse-video-2:text-to-video': {
      title: 'Late-night roadside diner dialogue in one continuous take',
      settings: '720p · 4 seconds · 16:9 · Native audio',
      input: {
        prompt:
          'Rain beads on the neon-lit glass of a quiet roadside diner at midnight. A slow 35mm dolly-in frames a tired chef sliding a ceramic mug across the chrome counter, looking up and saying: "Fresh pot just finished." Soft rain outside and the clink of porcelain.',
        resolution: '720p',
        duration: 4,
        aspectRatio: '16:9',
        audio: true,
        count: 1,
      },
      result: {
        src: '/playground-examples/muse-video-2-diner.mp4',
        thumbnail: '/playground-examples/muse-video-2-diner.webp',
        publishedAt: '2026-12-16',
        description:
          'Verified Meta Muse Video 2 720p 4-second native-audio video of a late-night roadside diner scene with synchronized dialogue and rain ambience',
        kind: 'video',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen preview generated via meta-undisclosed/meta-muse-video-2 (2026-12-16) at 720p (4s, 16:9, native synchronized audio).',
    },
    'meta/muse-video-2:video-edit': {
      title: 'Restyle source clip into crisp twilight snowfall',
      settings: '720p · 5 seconds · Source aspect ratio · Native audio',
      input: {
        prompt:
          'Restyle @Video1 into a snowy winter twilight with warm tungsten streetlamps reflecting off fresh snow, keeping the original camera motion and subject timing. Do not continue the clip.',
        resolution: '720p',
        duration: 5,
        aspectRatio: 'source',
        audio: true,
        count: 1,
      },
      notes:
        'Original OpenGen starter preset for Muse Video 2 video-edit (reference @Video1; bills output + input video seconds at $0.08/s). Attach a 24fps 720p source video before generating.',
    },
    'meta/muse-video-2:video-extend': {
      title: 'Continue seamlessly from the final frame of the clip',
      settings: '720p · 5 seconds · Source aspect ratio · Native audio',
      input: {
        prompt:
          'Continue from the previous video as the camera glides past the doorway into a softly lit courtyard, wind rustling leaves and distant footsteps echoing on wet stone.',
        resolution: '720p',
        duration: 5,
        aspectRatio: 'source',
        audio: true,
        count: 1,
      },
      notes:
        'Original OpenGen starter preset for Muse Video 2 video-extend (continues from the final frame; bills output + input video seconds at $0.08/s). Attach a 24fps 720p source video before generating.',
    },
    'alibaba/happy-wan:text-to-video': {
      title: 'Lantern-lit harbor ferry gliding at dusk',
      settings: '480p · 2 seconds · 16:9 · Native audio',
      input: {
        prompt:
          'Slow tracking shot along a timber pier at blue hour as a warm-lit wooden commuter ferry glides across rippled harbor water, soft bell chime and gentle waves lapping against pilings.',
        resolution: '480p',
        duration: 2,
        aspectRatio: '16:9',
        audio: true,
        count: 1,
      },
      result: {
        src: '/playground-examples/happy-wan-harbor-ferry.mp4',
        thumbnail: '/playground-examples/happy-wan-harbor-ferry.webp',
        publishedAt: '2026-12-08',
        description:
          'Verified HappyWan 480p 2-second native-audio video of a lantern-lit wooden harbor ferry gliding past a timber pier at blue hour',
        kind: 'video',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen preview generated via alibaba-model-studio-ap-southeast-1/alibaba-happy-wan (2026-12-08) using the compact 480p 2-second native-audio configuration.',
    },
    'alibaba/happy-wan:video-edit': {
      title: 'Restyle source clip into warm lantern-lit dusk',
      settings: '1080p · Source duration · Source aspect ratio · Native audio',
      input: {
        prompt:
          'Transform the lighting in the source clip into warm blue-hour harbor lantern light with soft water reflections while preserving the subject motion and camera framing.',
        resolution: '1080p',
        aspectRatio: 'source',
        audio: true,
        count: 1,
      },
      notes:
        'Original OpenGen starter preset for HappyWan video-edit (preserves source clip duration and aspect ratio). Attach a source video before generating.',
    },
    'alibaba/happy-wan:video-extend': {
      title: 'Continue harbor motion past the timber pier',
      settings: '1080p · 5 seconds · Source aspect ratio · Native audio',
      input: {
        prompt:
          'Continue smoothly forward from the end of the source clip as the ferry glides into open dusk water and warm pier lanterns recede behind.',
        resolution: '1080p',
        duration: 5,
        aspectRatio: 'source',
        audio: true,
        count: 1,
      },
      notes:
        'Original OpenGen starter preset for HappyWan video-extend (matches source aspect ratio). Attach a source video before generating.',
    },
    'alibaba/happy-wan-prime:text-to-video': {
      title: 'Rain-washed Kyoto tram turning past warm tea house',
      settings: '480p · 2 seconds · 16:9 · Native audio',
      input: {
        prompt:
          'Steady 50mm dolly shot of a vintage single-car tram gliding around a wet stone corner past glowing paper shoji screens at dusk, crisp reflections in puddles and quiet rain ambience.',
        resolution: '480p',
        duration: 2,
        aspectRatio: '16:9',
        audio: true,
        count: 1,
      },
      result: {
        src: '/playground-examples/happy-wan-prime-kyoto-tram.mp4',
        thumbnail: '/playground-examples/happy-wan-prime-kyoto-tram.webp',
        publishedAt: '2026-12-08',
        description:
          'Verified HappyWan Prime 480p 2-second native-audio video of a vintage Kyoto tram turning past glowing paper shoji screens in dusk rain',
        kind: 'video',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen preview generated via alibaba-model-studio-ap-southeast-1/alibaba-happy-wan-prime (2026-12-08) using the compact 480p 2-second native-audio configuration.',
    },
    'alibaba/happy-wan-prime:video-edit': {
      title: 'Restyle source street shot into rain-washed dusk',
      settings: '1080p · Source duration · Source aspect ratio · Native audio',
      input: {
        prompt:
          'Convert the source clip to wet dusk stone streets glowing with warm paper lantern reflections and gentle rain ambience while preserving original camera movement.',
        resolution: '1080p',
        aspectRatio: 'source',
        audio: true,
        count: 1,
      },
      notes:
        'Original OpenGen starter preset for HappyWan Prime video-edit (preserves source clip duration and aspect ratio). Attach a source video before generating.',
    },
    'alibaba/happy-wan-prime:video-extend': {
      title: 'Extend tram glide around the glowing corner',
      settings: '1080p · 5 seconds · Source aspect ratio · Native audio',
      input: {
        prompt:
          'Extend the source clip seamlessly as the tram completes its turn down the lantern-lit lane and rain ripples across the stone pavement.',
        resolution: '1080p',
        duration: 5,
        aspectRatio: 'source',
        audio: true,
        count: 1,
      },
      notes:
        'Original OpenGen starter preset for HappyWan Prime video-extend (matches source aspect ratio). Attach a source video before generating.',
    },
    'alibaba/wan-3.0:text-to-video': {
      title: 'Morning espresso pour in macro light',
      settings: '480p · 2 seconds · 16:9 · 1 video',
      input: {
        prompt:
          'Close-up macro shot of rich espresso pouring into a warm stoneware cup in soft morning cafe light, delicate crema forming and steam rising slowly.',
        resolution: '480p',
        duration: 2,
        aspectRatio: '16:9',
        count: 1,
      },
      result: {
        src: '/playground-examples/wan-3-0-espresso.mp4',
        thumbnail: '/playground-examples/wan-3-0-espresso.webp',
        publishedAt: '2026-12-07',
        description:
          'Verified Wan 3.0 480p 2-second macro video of rich espresso pouring into a stoneware cup',
        kind: 'video',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen preview generated via alibaba/ap-northeast-1/wan-3.0 (2026-12-07) using the compact 480p 2-second configuration.',
    },
    'alibaba/wan-3.0:image-to-video': {
      title: 'Animate a roadside billboard scene',
      settings: '480p · 2 seconds · 1 video',
      input: {
        prompt: wanPrompt,
        firstFrame: { url: billboardInput },
        duration: 2,
        resolution: '480p',
        count: 1,
      },
      reference: {
        src: '/playground-examples/billboard-sunset.webp',
        alt: 'A roadside shampoo billboard in warm sunset light',
        role: 'First frame',
        kind: 'image',
      },
      source: { label: 'OpenAI Cookbook reference image', url: gptSource },
      notes:
        'An original OpenGen prompt with an MIT-licensed reference image. Use this sample input to prepare your own generation.',
    },
    'alibaba/wan-3.0-prime:text-to-video': {
      title: 'Slow dolly-left past rain-slicked vinyl shop',
      settings: '720p · 5 seconds · 16:9 · Thinking enabled',
      input: {
        prompt:
          'Slow dolly-left shot across a warm-lit independent vinyl record storefront at dusk, wet asphalt reflections, steam rising from a street grate, crisp architectural detail.',
        resolution: '720p',
        duration: 5,
        aspectRatio: '16:9',
        thinking: true,
        promptExpansion: false,
        count: 1,
      },
      notes: 'Showcases Wan 3.0 Prime physical detail and thinking mode.',
    },
    'minimax/h3:text-to-video': {
      title: 'Six-block cyclist dawn boulevard glide',
      settings: '768p · 5 seconds · 16:9 · Native audio',
      input: {
        prompt:
          'A solitary road cyclist pedals smoothly forward along a quiet tree-lined boulevard at dawn. [Tracking shot, gentle push in] Golden morning rim lighting cuts through thin mist, commercial cinema color grade, natural tire hum.',
        resolution: '768p',
        duration: 5,
        aspectRatio: '16:9',
        count: 1,
      },
      notes: 'Follows the Hailuo/MiniMax 6-block formula with bracketed camera movement.',
    },
    'minimax/h3-highspeed:text-to-video': {
      title: 'Six-block glassblower furnace glow',
      settings: '768p · 5 seconds · 16:9 · Native audio',
      input: {
        prompt:
          'An artisan glassblower rotates a glowing molten vessel at the end of a steel blowpipe inside a dim studio. [Slow push in] Warm amber furnace light and crisp rim reflections, documentary cinema style, mute, mouth closed.',
        resolution: '768p',
        duration: 5,
        aspectRatio: '16:9',
        count: 1,
      },
      notes: 'Community 6-block Hailuo formula including bracketed camera move and mute cue.',
    },
    'minimax/h3-lite:text-to-video': {
      title: 'Six-block sailboats leaving quiet harbor',
      settings: '480p · 4 seconds · 16:9 · Native audio',
      input: {
        prompt:
          'Two white wooden sailboats glide past a weathered stone breakwater into open sea. [Pan left, steady drone shot] Crisp morning coastal daylight and gentle water ripples, natural cinema look.',
        resolution: '480p',
        duration: 4,
        aspectRatio: '16:9',
        count: 1,
      },
      result: {
        src: '/playground-examples/minimax-h3-lite-harbor.mp4',
        thumbnail: '/playground-examples/minimax-h3-lite-harbor.webp',
        publishedAt: '2026-12-07',
        description:
          'Verified MiniMax H3 Lite 480p 4-second aerial video of two sailboats gliding past a stone breakwater',
        kind: 'video',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen preview generated via MiniMax (2026-12-07) using the 6-block bracketed camera formula.',
    },
    'minimax/h3-max:text-to-video': {
      title: 'Sub-second precision studio perfume pour',
      settings: '768p · 5 seconds · 16:9 · Native audio',
      input: {
        prompt:
          'Amber botanical oil drops slowly onto dark volcanic basalt inside a minimalist studio. [Macro push in, 100mm lens] Soft diffused overhead key light and subtle specular highlights, high-craft commercial style.',
        resolution: '768p',
        duration: 5,
        aspectRatio: '16:9',
        count: 1,
      },
      notes: 'Supports continuous sub-second durations (0.92–15s) alongside 5s/10s presets.',
    },
    'fal/h3-max-turbo:text-to-video': {
      title: 'Turbo six-block urban tram rain glide',
      settings: '768p · 5 seconds · 16:9 · Native audio',
      input: {
        prompt:
          'A vintage green streetcar glides smoothly along wet iron rails through a historic European square. [Tracking shot] Cool overcast twilight balanced by warm shopfront glow, crisp cinema grain.',
        resolution: '768p',
        duration: 5,
        aspectRatio: '16:9',
        count: 1,
      },
      notes: 'Uses the MiniMax 6-block formula tuned for fal H3 Max Turbo.',
    },
    'pika/h3-flex:text-to-video': {
      title: 'Six-block mountain cabin chimney smoke',
      settings: '768p · 5 seconds · 16:9 · Native audio',
      input: {
        prompt:
          'Thin white woodsmoke drifts upward from a stone cabin chimney nestled among frost-covered pines. [Crane up, slow tilt] Soft blue-hour snow light and warm cabin windows, cinema style.',
        resolution: '768p',
        duration: 5,
        aspectRatio: '16:9',
        count: 1,
      },
      notes: 'Community 6-block bracketed camera prompt for Pika H3 Flex.',
    },
    'google/gemini-omni-1.2-flash:text-to-video': {
      title: 'Audio-synced courtyard fountain footsteps',
      settings: '720p · 5 seconds · 16:9 · Native audio',
      input: {
        prompt:
          'Single continuous tracking shot following leather boots walking across damp limestone courtyard tiles toward a tiered stone fountain. Soft water splash and synchronized crisp footsteps on wet stone.',
        resolution: '720p',
        duration: 5,
        aspectRatio: '16:9',
        count: 1,
      },
      notes: 'Designed for Gemini Omni 1.2 Flash audio-visual synchronization.',
    },
    'google/gemini-omni-1.1-flash:text-to-video': {
      title: 'Handheld café terrace morning foley',
      settings: '360p · 4 seconds · 16:9 · Native audio',
      input: {
        prompt:
          'Handheld medium shot across an outdoor bistro table as dappled sunlight shifts over a porcelain cup and folded newspaper. Subtle morning street tone and soft breeze.',
        resolution: '360p',
        duration: 4,
        aspectRatio: '16:9',
        count: 1,
      },
      result: {
        src: '/playground-examples/gemini-omni-1-1-flash-cafe.mp4',
        thumbnail: '/playground-examples/gemini-omni-1-1-flash-cafe.webp',
        publishedAt: '2026-12-07',
        description:
          'Verified Gemini Omni 1.1 Flash 360p 4-second handheld video of a sunlit cafe table with coffee and newspaper',
        kind: 'video',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen preview generated via fal (2026-12-07) pairing handheld motion with ambient foley.',
    },
    'bfl/flux-3-video:text-to-video': {
      title: 'Continuous dolly across brutalist gallery',
      settings: '720p · 5 seconds · 16:9 · Audio on',
      input: {
        prompt:
          'Single continuous 35mm tracking shot gliding forward through a sunlit board-formed concrete gallery where sharp geometric shadows slowly lengthen across travertine floors, quiet gallery room tone.',
        resolution: '720p',
        duration: 5,
        aspectRatio: '16:9',
        audio: true,
        count: 1,
      },
      notes: 'Natural language camera rig and architectural lighting for FLUX 3 Video.',
    },
    'fal/flux-3-max-video:text-to-video': {
      title: 'Orbital reveal of sculptural brass lamp',
      settings: '720p · 5 seconds · 16:9 · Audio on',
      input: {
        prompt:
          'Smooth 90-degree camera arc around a brushed brass table lamp resting on dark walnut in an evening study, warm pool of tungsten light across linen wallpaper, subtle vinyl crackle room tone.',
        resolution: '720p',
        duration: 5,
        aspectRatio: '16:9',
        audio: true,
        count: 1,
      },
      notes: 'Continuous camera arc with subtle room tone for FLUX 3 Max Video.',
    },
    'xai/grok-imagine-video-1.5:text-to-video': {
      title: 'Handheld vérité night market wok steam',
      settings: '720p · 5 seconds · 16:9 · Audio on',
      input: {
        prompt:
          'Handheld vérité medium close-up at an open-air night food stall as fragrant steam curls off a cast-iron skillet beneath warm hanging bulbs, synchronized sizzle and quiet street murmur.',
        resolution: '720p',
        duration: 5,
        aspectRatio: '16:9',
        audio: true,
        count: 1,
      },
      notes: 'Uses handheld vérité framing and synchronized ambient foley.',
    },
    'xai/grok-imagine-video-1.5-lite:text-to-video': {
      title: 'Aerial glide over terraced emerald tea hills',
      settings: '480p · 4 seconds · 16:9 · Audio on',
      input: {
        prompt:
          'Smooth low-altitude tracking glide over terraced emerald tea slopes at dawn as thin valley clouds lift cleanly between ridges, soft morning wind.',
        resolution: '480p',
        duration: 4,
        aspectRatio: '16:9',
        audio: true,
        count: 1,
      },
      result: {
        src: '/playground-examples/grok-imagine-video-1-5-lite-tea.mp4',
        thumbnail: '/playground-examples/grok-imagine-video-1-5-lite-tea.webp',
        publishedAt: '2026-12-07',
        description:
          'Verified Grok Imagine Video 1.5 Lite 480p 4-second aerial video over terraced emerald tea hills at dawn',
        kind: 'video',
      },
      badgeLabel: 'Verified preview',
      notes: 'Verified OpenGen preview generated via fal (2026-12-07) at 480p with native audio.',
    },
    'xai/grok-imagine-video:video-edit': {
      title: 'Blue-hour atmospheric re-light edit',
      settings: 'Video edit · Source aspect ratio · Audio on',
      input: {
        prompt:
          'Shift the scene lighting smoothly into crisp blue-hour twilight with warm glowing window accents while keeping original subject motion and camera framing intact.',
        aspectRatio: 'source',
        audio: true,
        count: 1,
      },
      notes: 'Attach a source video clip to re-light or restyle while preserving original motion.',
    },
    'xai/grok-imagine-video:video-extend': {
      title: 'Continue camera glide seamlessly',
      settings: 'Video extend · 5 seconds · Source aspect ratio',
      input: {
        prompt:
          'Continue the existing camera glide smoothly forward into the surrounding architectural space with consistent lighting, pace, and ambient foley.',
        duration: 5,
        aspectRatio: 'source',
        audio: true,
        count: 1,
      },
      notes: 'Attach a source video clip to extend it seamlessly by 5 seconds.',
    },

    // === Image Families ===
    'openai/gpt-image-2.6-sunburst:text-to-image': {
      title: 'Clean product comparison bento UI card',
      settings: '1K · Medium quality · 16:9 · 1 PNG',
      input: {
        prompt:
          'High-craft UI/UX dashboard mockup card on deep emerald #061c15 surface with crisp cream #faf8f2 typography, viva magenta primary action button, tabular route latency bars, and clean geometric grid.',
        resolution: '1K',
        aspectRatio: '16:9',
        quality: 'medium',
        outputFormat: 'png',
        count: 1,
      },
      notes: 'GPT Image 2.6 Sunburst excels at structured UI layouts and exact palette adherence.',
    },
    'openai/gpt-image-2.6-flare:text-to-image': {
      title: 'Botanical apothecary infographic poster',
      settings: '1K · Medium quality · 3:4 · 1 PNG',
      input: {
        prompt:
          "Clean editorial botanical infographic poster titled 'FOREST ESSENTIALS' in crisp sans-serif type, three labeled glass dropper bottles on warm paper cream #f6f3ec background, fine technical callout lines.",
        resolution: '1K',
        aspectRatio: '3:4',
        quality: 'medium',
        outputFormat: 'png',
        count: 1,
      },
      notes: 'Tuned for GPT Image 2.6 Flare fast typography and clean infographic structure.',
    },
    'openai/gpt-image-2.5-sunburst:text-to-image': {
      title: 'Modular synthesizer faceplate diagram',
      settings: '1K · Medium quality · 4:3 · 1 PNG',
      input: {
        prompt:
          "Overhead flat-lay product photograph of a retro-futuristic brushed aluminum synthesizer module labeled 'OPENGEN MK-II', crisp knurled knobs, aqua and magenta LED indicators, studio softbox lighting.",
        resolution: '1K',
        aspectRatio: '4:3',
        quality: 'medium',
        outputFormat: 'png',
        count: 1,
      },
      notes: 'Demonstrates GPT Image 2.5 Sunburst precision labeling and industrial design.',
    },
    'openai/gpt-image-2.5-flare:text-to-image': {
      title: 'Architectural elevation blueprint card',
      settings: '1K · Medium quality · 1:1 · 1 PNG',
      input: {
        prompt:
          "Clean architectural axonometric illustration of a timber courtyard pavilion on textured off-white cotton paper, crisp ink linework, muted sage and apricot accents, title block reading 'COURTYARD 04'.",
        resolution: '1K',
        aspectRatio: '1:1',
        quality: 'medium',
        outputFormat: 'png',
        count: 1,
      },
      notes: 'Fast editorial diagram preset for GPT Image 2.5 Flare.',
    },
    'openai/gpt-image-2:text-to-image': {
      title: 'Architectural stoneware studio still life',
      settings: '1K · Low quality · 1:1 · 1 PNG',
      input: {
        prompt:
          'Hand-thrown matte stoneware teapot resting on a travertine plinth in morning window light, crisp shadows, medium-format editorial studio photography.',
        resolution: '1K',
        aspectRatio: '1:1',
        quality: 'low',
        count: 1,
        outputFormat: 'png',
      },
      notes:
        'An original OpenGen starter prompt sized to the low-cost 1K PNG configuration. Loading it prepares your draft without spending credit.',
    },
    'openai/gpt-image-2:image-edit': {
      title: 'Change the season in a billboard scene',
      settings: '1024 × 1536 · Medium quality · 1 PNG',
      input: {
        prompt: winterPrompt,
        references: [{ type: 'image', asset: { url: billboardInput } }],
        size: { width: 1024, height: 1536 },
        quality: 'medium',
        count: 1,
        outputFormat: 'png',
      },
      reference: {
        src: '/playground-examples/billboard-sunset.webp',
        alt: 'A roadside shampoo billboard in warm sunset light',
        role: 'Input image',
        kind: 'image',
      },
      result: {
        src: '/playground-examples/billboard-winter.webp',
        thumbnail: '/playground-examples/billboard-winter-thumb.webp',
        description: 'The same roadside billboard on a snowy winter evening',
        kind: 'image',
      },
      source: { label: 'OpenAI Cookbook', url: gptSource },
      notes:
        'This edit uses the original cookbook prompt and reference. The images shown are resized previews.',
    },
    'kling/kling-image-4.0:text-to-image': {
      title: 'Ceramic studio coffee pour editorial still',
      settings: '2K · 3:2 · 1 image',
      input: {
        prompt:
          'Editorial daylight photograph inside a sunlit Kyoto ceramics workshop: handcrafted speckled stoneware pour-over dripper steaming into a ribbed glass carafe on pale hinoki wood, subtle morning dust motes, natural film grain, 50mm lens depth of field.',
        resolution: '2K',
        aspectRatio: '3:2',
        count: 1,
      },
      result: {
        src: '/playground-examples/kling-image-4-coffee-pour.webp',
        thumbnail: '/playground-examples/kling-image-4-coffee-pour-thumb.webp',
        publishedAt: '2026-12-10',
        description:
          'Verified Kling Image 4.0 2K 3:2 editorial photograph of a handcrafted speckled stoneware pour-over dripper steaming into a ribbed glass carafe on pale hinoki wood inside a sunlit Kyoto ceramics workshop',
        kind: 'image',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen preview generated via kling-ap-southeast-1/kling-kling-image-4.0 (2026-12-10) at 2K (3:2, PNG, watermark: false).',
    },
    'kling/kling-image-4.0:image-edit': {
      title: 'Billboard alpine dusk edit',
      settings: '2K · Reference image · 1 image',
      input: {
        prompt:
          'Using @Image1 as reference, re-stage the roadside billboard under a crisp alpine blue-hour dusk with warm headlamp glow along the asphalt while preserving every letter and graphic on the billboard.',
        references: [{ type: 'image', asset: { url: billboardInput } }],
        resolution: '2K',
        aspectRatio: 'auto',
        count: 1,
      },
      reference: {
        src: '/playground-examples/billboard-sunset.webp',
        alt: 'A roadside shampoo billboard in warm sunset light',
        role: 'Reference image',
        kind: 'image',
      },
      source: { label: 'OpenAI Cookbook reference image', url: gptSource },
      notes:
        'Kling Image 4.0 image-edit supports 1–10 image references (@Image1..@Image10) at 2K, 4K, or 8K resolution across official Kling AI Singapore and fal.',
    },
    'google/nano-banana-3:text-to-image': {
      title: 'Architectural brass astrolabe editorial study',
      settings: '1K · 3:2 · PNG · 1 image',
      input: {
        prompt:
          "Studio macro photograph of an engraved solid brass pocket astrolabe resting on dark honed slate, crisp etched markings reading 'SOLSTICE III', soft north-window key light with razor-sharp metallic bevels.",
        resolution: '1K',
        aspectRatio: '3:2',
        outputFormat: 'png',
        count: 1,
      },
      result: {
        src: '/playground-examples/nano-banana-3-astrolabe.webp',
        thumbnail: '/playground-examples/nano-banana-3-astrolabe-thumb.webp',
        publishedAt: '2026-12-09',
        description:
          "Verified Nano Banana 3 1K 3:2 studio macro photograph of an engraved solid brass pocket astrolabe reading 'SOLSTICE III' resting on dark honed slate",
        kind: 'image',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen preview generated via Google (2026-12-09) at 1K (3:2, PNG, minimal thinking).',
    },
    'google/nano-banana-3:image-edit': {
      title: 'Billboard winter twilight edit',
      settings: '1K · Reference image · PNG · 1 image',
      input: {
        prompt:
          'Transform the roadside billboard scene into a crisp winter twilight with soft snowfall dusting the pines while preserving every letter on the signage.',
        references: [{ type: 'image', asset: { url: billboardInput } }],
        resolution: '1K',
        outputFormat: 'png',
        count: 1,
      },
      reference: {
        src: '/playground-examples/billboard-sunset.webp',
        alt: 'A roadside shampoo billboard in warm sunset light',
        role: 'Input image',
        kind: 'image',
      },
      source: { label: 'OpenAI Cookbook reference image', url: gptSource },
      notes:
        'Nano Banana 3 image-edit supports up to 14 reference images, native RGBA PNG transparency, and hard binary PNG masks (Google and fal routes).',
    },
    'google/nano-banana-3:image-upscale': {
      title: 'Direct 2K upsampling of roadside billboard',
      settings: '2K · Reference image · PNG',
      input: {
        references: [{ type: 'image', asset: { url: billboardInput } }],
        resolution: '2K',
        outputFormat: 'png',
      },
      reference: {
        src: '/playground-examples/billboard-sunset.webp',
        alt: 'A roadside shampoo billboard in warm sunset light',
        role: 'Source image',
        kind: 'image',
      },
      source: { label: 'OpenAI Cookbook reference image', url: gptSource },
      notes:
        'Direct upsampling via Nano Banana 3 (2K, 4K, or 8K on Google and fal) preserves composition and source aspect ratio without requiring a text prompt.',
    },
    'google/nano-banana-2.1:text-to-image': {
      title: '35mm neon rain street corner editorial',
      settings: '1K · 3:2 · 1 image',
      input: {
        prompt:
          "35mm film camera street photograph of a corner flower shop at blue hour after rain, natural film grain, warm tungsten interior glowing against wet cobblestones, hand-painted window sign reading 'FLORA'.",
        resolution: '1K',
        aspectRatio: '3:2',
        count: 1,
      },
      notes: 'Grounded in Nano Banana community 35mm street photography and crisp signage prompts.',
    },
    'google/nano-banana-2.1:image-edit': {
      title: 'Editorial billboard season transform',
      settings: '1K · Reference image · 1 image',
      input: {
        prompt:
          'Transform the roadside scene into crisp winter twilight with light snowfall dusting the evergreens while preserving every letter on the billboard.',
        references: [{ type: 'image', asset: { url: billboardInput } }],
        resolution: '1K',
        count: 1,
      },
      reference: {
        src: '/playground-examples/billboard-sunset.webp',
        alt: 'A roadside shampoo billboard in warm sunset light',
        role: 'Input image',
        kind: 'image',
      },
      source: { label: 'OpenAI Cookbook reference image', url: gptSource },
      notes: 'Nano Banana 2.1 also supports optional PDF document references in image-edit.',
    },
    'google/nano-banana-pro:text-to-image': {
      title: 'Multi-line editorial magazine cover',
      settings: '1K · 3:4 · 1 image',
      input: {
        prompt:
          "Editorial architecture magazine cover photographed on medium-format film, sunlit terracotta stairwell casting geometric shadows, crisp multi-line masthead reading 'LIGHT & FORM' above subtitle 'AUTUMN ISSUE'.",
        resolution: '1K',
        aspectRatio: '3:4',
        count: 1,
      },
      notes: 'Nano Banana Pro preset showcasing crisp multi-line editorial typography.',
    },
    'google/nano-banana-2:text-to-image': {
      title: '35mm rainy station platform portrait',
      settings: '1K · 16:9 · 1 image',
      input: {
        prompt:
          '35mm film camera candid wide shot of a quiet commuter train platform in misty twilight, subtle halation around overhead lamps, wet concrete reflections, natural color grading.',
        resolution: '1K',
        aspectRatio: '16:9',
        count: 1,
      },
      notes: 'Atmospheric 35mm cinema still preset for Nano Banana 2.',
    },
    'google/nano-banana-2-lite:text-to-image': {
      title: 'Sunlit bookshop sidewalk stand',
      settings: '1K · 4:3 · 1 image',
      input: {
        prompt:
          "35mm street photograph of wooden crates of vintage art books outside a Paris bookshop, crisp painted fascia reading 'LIBRAIRIE', dappled morning plane-tree shadows.",
        resolution: '1K',
        aspectRatio: '4:3',
        count: 1,
      },
      result: {
        src: '/playground-examples/nano-banana-2-lite-librairie.webp',
        thumbnail: '/playground-examples/nano-banana-2-lite-librairie-thumb.webp',
        publishedAt: '2026-12-07',
        description:
          "Verified Nano Banana 2 Lite 1K street photograph of a Paris bookshop with 'LIBRAIRIE' fascia and crates of vintage art books",
        kind: 'image',
      },
      badgeLabel: 'Verified preview',
      notes: 'Verified OpenGen preview generated via Google (2026-12-07).',
    },
    'minimax/h3-image:text-to-image': {
      title: 'Matte sage ceramic pour-over brief',
      settings: '2K · 1:1 · 1 image',
      input: {
        prompt:
          'Matte sage-green ceramic pour-over coffee dripper resting on brushed travertine, dark espresso crema dripping into ribbed glass carafe, sunlit kitchen studio setting, hard afternoon sun with crisp fill flash, centered 3/4 composition.',
        resolution: '2K',
        aspectRatio: '1:1',
        count: 1,
      },
      notes: 'Structured visual brief (Subject → Details → Setting → Light/Color → Composition).',
    },
    'minimax/h3-image-highspeed:text-to-image': {
      title: 'Highspeed citrus glassware tabletop',
      settings: '2K · 4:3 · 1 image',
      input: {
        prompt:
          'Hand-blown pale aqua drinking glass beside sliced yuzu on honed limestone, crisp morning window refraction and sharp caustic shadows, editorial overhead 45-degree tabletop composition.',
        resolution: '2K',
        aspectRatio: '4:3',
        count: 1,
      },
      notes: 'Visual brief preset tuned for MiniMax H3 Image Highspeed.',
    },
    'bfl/flux-3-image:text-to-image': {
      title: 'Hasselblad X2D typography poster study',
      settings: '1K · 3:4 · 1 image',
      input: {
        prompt:
          "Shot on Hasselblad X2D, 135mm lens at f/5.6, natural overcast daylight. Minimalist gallery poster framed in brushed oak reading 'HORIZON' in bold Swiss grotesk type above a coastal horizon photograph.",
        resolution: '1K',
        aspectRatio: '3:4',
        count: 1,
      },
      notes: 'FLUX 3 natural-language camera/lens specification with quoted typography.',
    },
    'bfl/flux-3-klein:text-to-image': {
      title: 'Hasselblad overcast linen & glass bottle',
      settings: '1K · 4:3 · 1 image',
      input: {
        prompt:
          "Shot on Hasselblad X2D, 90mm macro lens at f/4, soft overcast window daylight. Amber apothecary bottle with crisp cream paper label reading 'LUMEN' resting on raw unbleached linen.",
        resolution: '1K',
        aspectRatio: '4:3',
        count: 1,
      },
      result: {
        src: '/playground-examples/flux-3-klein-apothecary.webp',
        thumbnail: '/playground-examples/flux-3-klein-apothecary-thumb.webp',
        publishedAt: '2026-12-07',
        description:
          "Verified FLUX 3 Klein 1K photograph of an amber apothecary bottle labeled 'LUMEN' on raw unbleached linen",
        kind: 'image',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen preview generated via Black Forest Labs (2026-12-07) with Hasselblad lens spec and quoted label typography.',
    },
    'xai/grok-imagine-image-2.0:text-to-image': {
      title: 'Visual brief matte ceramic & fill flash',
      settings: '1K · Low quality · 1:1 · 1 image',
      input: {
        prompt:
          'Subject: matte sage-green ceramic pour-over dripper with hand-glazed rim. Setting: warm oak counter against plaster wall. Light: hard afternoon sun paired with subtle on-camera fill flash. Composition: clean 3/4 hero framing.',
        resolution: '1K',
        aspectRatio: '1:1',
        quality: 'low',
        count: 1,
      },
      result: {
        src: '/playground-examples/grok-imagine-image-2-ceramic.webp',
        thumbnail: '/playground-examples/grok-imagine-image-2-ceramic-thumb.webp',
        publishedAt: '2026-12-07',
        description:
          'Verified Grok Imagine Image 2.0 1K image of a matte sage-green ceramic pour-over dripper on a warm oak counter',
        kind: 'image',
      },
      badgeLabel: 'Verified preview',
      notes: 'Verified OpenGen preview generated via fal (2026-12-07) at low quality tier.',
    },
    'bytedance/seedream-5.5:text-to-image': {
      title: 'Editorial linen blazer studio portrait',
      settings: '1K · 3:4 · 1 image',
      input: {
        prompt:
          "Editorial fashion studio portrait against seamless warm cream paper, tailored olive linen jacket, crisp studio key light with soft reflector fill, subtle woven label reading 'ATELIER 09', medium-format film clarity.",
        resolution: '1K',
        aspectRatio: '3:4',
        count: 1,
      },
      result: {
        src: '/playground-examples/seedream-5-5-atelier.webp',
        thumbnail: '/playground-examples/seedream-5-5-atelier-thumb.webp',
        publishedAt: '2026-12-07',
        description:
          "Verified Seedream 5.5 1K studio portrait wearing an olive linen jacket with woven 'ATELIER 09' label",
        kind: 'image',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen preview generated via byteplus-modelark-ap-southeast-1/bytedance-seedream-5.5 (2026-12-07).',
    },
    'bytedance/seedream-5.0-pro:text-to-image': {
      title: 'Sunlit glass botanical conservatory',
      settings: '1K · 4:3 · 1 image',
      input: {
        prompt:
          'Sunlit glass botanical conservatory filled with architectural palms and warm limestone walkways, clean natural daylight, medium-format architectural photography.',
        resolution: '1K',
        aspectRatio: '4:3',
        count: 1,
      },
      notes:
        'An original OpenGen starter prompt for Seedream 5.0 Pro at 1K resolution. No preview image is fabricated; load the settings and review before generating.',
    },
    'bytedance/seedream-5.0-pro:image-edit': {
      title: 'Billboard winter snowfall edit',
      settings: '1K · Reference image · 1 image',
      input: {
        prompt:
          'Replace the warm sunset atmosphere with a crisp snowy winter evening and cool blue-hour ambient light while keeping the billboard intact.',
        references: [{ type: 'image', asset: { url: billboardInput } }],
        resolution: '1K',
        count: 1,
      },
      reference: {
        src: '/playground-examples/billboard-sunset.webp',
        alt: 'A roadside shampoo billboard in warm sunset light',
        role: 'Input image',
        kind: 'image',
      },
      source: { label: 'OpenAI Cookbook reference image', url: gptSource },
      notes: 'Seedream 5.0 Pro image edit preset using the MIT-licensed billboard reference.',
    },
    'bytedance/seedream-5.0-flash:text-to-image': {
      title: 'Minimalist packaging box studio shot',
      settings: '1K · 1:1 · 1 image',
      input: {
        prompt:
          "Clean studio product shot of a debossed matte forest-green skincare box labeled 'SOLSTICE 05' on brushed travertine, crisp key lighting, medium-format sharpness.",
        resolution: '1K',
        aspectRatio: '1:1',
        count: 1,
      },
      result: {
        src: '/playground-examples/seedream-5-0-flash-solstice.webp',
        thumbnail: '/playground-examples/seedream-5-0-flash-solstice-thumb.webp',
        publishedAt: '2026-12-07',
        description:
          "Verified Seedream 5.0 Flash 1K studio shot of a matte forest-green skincare box labeled 'SOLSTICE 05' on travertine",
        kind: 'image',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen preview generated via byteplus-modelark-ap-southeast-1/bytedance-seedream-5.0-flash (2026-12-07).',
    },
    'bytedance/seedream-5.0-lite:text-to-image': {
      title: 'Modernist concrete courtyard shadows',
      settings: '2K · 16:9 · 1 image',
      input: {
        prompt:
          'Minimalist concrete courtyard with a still reflecting pool and olive tree shadows across warm plaster walls, clean natural daylight, medium-format architectural photography.',
        resolution: '2K',
        aspectRatio: '16:9',
        count: 1,
      },
      notes: 'Default 2K architectural photography preset for Seedream 5.0 Lite.',
    },
    'bytedance/seedream-4.5:text-to-image': {
      title: 'Brushed steel espresso kettle still life',
      settings: '2K · 4:3 · 1 image',
      input: {
        prompt:
          'Brushed stainless gooseneck kettle beside a dark walnut dosing tray on honed soapstone, clean studio side lighting, razor-sharp metallic textures.',
        resolution: '2K',
        aspectRatio: '4:3',
        count: 1,
      },
      notes: 'Clean 2K studio product preset for Seedream 4.5.',
    },
    'bytedance/seedream-4.0:text-to-image': {
      title: 'Terracotta vase & dried eucalyptus study',
      settings: '1K · 3:4 · 1 image',
      input: {
        prompt:
          'Unglazed terracotta amphora holding silver-dollar eucalyptus stems beside a plaster archway, warm afternoon sidelight, editorial interior photography.',
        resolution: '1K',
        aspectRatio: '3:4',
        count: 1,
      },
      notes: 'Balanced 1K interior still-life preset for Seedream 4.0.',
    },
    'qwen/image-2.1:text-to-image': {
      title: '85mm artisan ceramics shelf study',
      settings: '1K · 4:3 · Documented weights-only model',
      input: {
        prompt:
          'Hand-glazed celadon teacups arranged on charred cedar shelving, quiet gallery interior, 85mm lens f/2.8, soft diffused skylight, crisp ceramic crackle glaze texture.',
        resolution: '1K',
        aspectRatio: '4:3',
        count: 1,
      },
      notes:
        'Open-weights model (0 hosted active routes). Use this starter prompt and schema-verified settings for self-hosted deployments.',
    },
    'qwen/image-2.1-turbo:text-to-image': {
      title: '85mm sunlit bookstore window display',
      settings: '1K · 1:1 · 1 image',
      input: {
        prompt:
          "Independent design bookstore corner window display with stacked linen monographs, 85mm lens f/4, crisp gold-leaf window lettering reading 'MONOGRAPH', warm morning light.",
        resolution: '1K',
        aspectRatio: '1:1',
        count: 1,
      },
      result: {
        src: '/playground-examples/qwen-image-2-1-turbo-monograph.webp',
        thumbnail: '/playground-examples/qwen-image-2-1-turbo-monograph-thumb.webp',
        publishedAt: '2026-12-07',
        description:
          "Verified Qwen Image 2.1 Turbo 1K photograph of a design bookstore window with gold-leaf 'MONOGRAPH' lettering and stacked linen books",
        kind: 'image',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen preview generated via alibaba-model-studio-ap-northeast-1/qwen-image-2.1-turbo (2026-12-07).',
    },
    'alibaba/qwen-image-2.1-pro:text-to-image': {
      title: '85mm precision horology dial macro',
      settings: '1K · 1:1 · 1 image',
      input: {
        prompt:
          'Mechanical chronograph watch resting on dark slate, 85mm macro lens, crisp sapphire crystal anti-reflective sheen, finely brushed steel bezel and embossed dial numerals, studio rim lighting.',
        resolution: '1K',
        aspectRatio: '1:1',
        count: 1,
      },
      notes: 'Material-texture and typography focused starter preset for Qwen Image 2.1 Pro.',
    },
    'alibaba/qwen-image-3.0-pro:text-to-image': {
      title: 'Storefront sign & material precision study',
      settings: '1K · 4:3 · 1 image',
      input: {
        prompt:
          "Modernist neighborhood bakery facade with warm timber framing and frosted glass transom, painted brass sign reading 'GRAND OPENING', 85mm lens, morning sun, crisp wood grain and plaster textures.",
        resolution: '1K',
        aspectRatio: '4:3',
        count: 1,
      },
      notes: 'Qwen Image 3.0 Pro starter preset highlighting crisp signage and surface grain.',
    },
    'fal/qwen-image-3:text-to-image': {
      title: 'Precision storefront text edit study',
      settings: '1K · 16:9 · 1 image',
      input: {
        prompt:
          "Minimalist coastal cafe exterior in bleached oak and limestone, clean enamel fascia sign reading 'ATELIER MER', 85mm lens, crisp natural daylight, realistic stucco and timber textures.",
        resolution: '1K',
        aspectRatio: '16:9',
        count: 1,
      },
      result: {
        src: '/playground-examples/fal-qwen-image-3-atelier-mer.webp',
        thumbnail: '/playground-examples/fal-qwen-image-3-atelier-mer-thumb.webp',
        publishedAt: '2026-12-07',
        description:
          "Verified Qwen Image 3 1K architectural exterior of a bleached oak and limestone cafe with 'ATELIER MER' enamel sign",
        kind: 'image',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen preview generated via fal (2026-12-07) showcasing crisp signage and material grain.',
    },

    // === Enhancement & Utility Families ===
    'clarity/clarity-upscaler:image-upscale': {
      title: 'Fine detail & natural micro-texture refine',
      settings: '2× upscale · Strength 0.35 · PNG',
      input: {
        prompt:
          'Upscale refine, realistic light and shadows, crisp micro-textures, natural foliage and surface grain, controlled local contrast.',
        references: [{ type: 'image', asset: { url: billboardInput } }],
        scale: 2,
        strength: 0.35,
        outputFormat: 'png',
      },
      reference: {
        src: '/playground-examples/billboard-sunset.webp',
        alt: 'A roadside shampoo billboard in warm sunset light',
        role: 'Input image',
        kind: 'image',
      },
      source: { label: 'OpenAI Cookbook reference image', url: gptSource },
      notes:
        'Uses Clarity Upscaler community refine prompt at conservative 0.35 strength to avoid hallucination.',
    },
    'bria/remove-background:background-remove': {
      title: 'Clean alpha subject cutout',
      settings: 'Transparent PNG · Auto foreground isolation',
      input: {
        references: [{ type: 'image', asset: { url: billboardInput } }],
        outputFormat: 'png',
      },
      reference: {
        src: '/playground-examples/billboard-sunset.webp',
        alt: 'A roadside shampoo billboard in warm sunset light',
        role: 'Input image',
        kind: 'image',
      },
      source: { label: 'OpenAI Cookbook reference image', url: gptSource },
      notes:
        'Isolates the primary foreground subject onto a clean alpha channel. Inspect the result with the Transparency grid toggle.',
    },

    // === Text-to-Speech Families ===
    'openai/gpt-4o-mini-tts:text-to-speech': {
      title: 'Natural product studio narration',
      settings: 'MP3 · Voice: coral · Speed 1.0× · Documented route',
      input: {
        prompt:
          "Welcome back to the studio. Today we're routing every generation to the fastest verified endpoint—automatically.",
        voice: 'coral',
        speed: 1,
        outputFormat: 'mp3',
        systemPrompt: 'Warm, clear studio narrator with natural conversational pacing.',
      },
      notes:
        'Documented route (`adapter: null`). Copy or load this expressive script and voice preset into your draft.',
    },
    'minimax/speech-02-hd:text-to-speech': {
      title: 'Expressive studio briefing voiceover',
      settings: 'MP3 · Voice: English_expressive_narrator · Speed 1.0× · Documented route',
      input: {
        prompt:
          'Morning light moves slowly across the quiet courtyard, while every provider route stays transparent—down to the fraction of a cent.',
        voice: 'English_expressive_narrator',
        speed: 1,
        outputFormat: 'mp3',
      },
      notes:
        'Documented route. Load this MiniMax Speech-02 HD preset to test voice and speed controls.',
    },
    'alibaba/cosyvoice-v3-flash:text-to-speech': {
      title: 'Low-latency multilingual product narration',
      settings: 'MP3 · Voice: longanyang · Speed 1.0× · Documented route',
      input: {
        prompt:
          'Welcome to the daily product briefing. Compare Singapore and Beijing Model Studio routes before submitting your batch.',
        voice: 'longanyang',
        speed: 1,
        outputFormat: 'mp3',
      },
      notes:
        'Documented Alibaba Cloud Model Studio CosyVoice v3 Flash preset comparing Singapore ($0.013/1k) and Beijing ($0.014335/1k).',
    },
    'alibaba/cosyvoice-v3-plus:text-to-speech': {
      title: 'High-expressiveness brand storytelling',
      settings: 'MP3 · Voice: longanhuan · Speed 1.0× · Documented route',
      input: {
        prompt:
          'Crafted for studio-grade narration and expressive prosody across English and Mandarin scripts.',
        voice: 'longanhuan',
        speed: 1,
        outputFormat: 'mp3',
      },
      notes:
        'Documented Alibaba Cloud Model Studio CosyVoice v3 Plus preset comparing Singapore ($0.026/1k) and Beijing ($0.028671/1k).',
    },
    'qwen/qwen3-tts-flash:text-to-speech': {
      title: 'Fast short-form Qwen3-TTS Flash read',
      settings: 'WAV · Voice: Cherry · Documented route',
      input: {
        prompt:
          'Quick status update: your synthesis job is queued on the lowest-cost regional endpoint.',
        voice: 'Cherry',
      },
      notes:
        'Documented Alibaba Cloud Model Studio Qwen3-TTS Flash preset (600-character limit) comparing Singapore ($0.01/1k) and Beijing ($0.011469/1k).',
    },
    'qwen/qwen3-tts:text-to-speech': {
      title: 'Open-weights Qwen3-TTS style-directed narration',
      settings: 'Voice: Serena · Style instruction · Documented route',
      input: {
        prompt:
          'Open-weights Qwen3-TTS brings customizable voice synthesis and style direction to transparent per-character pricing.',
        voice: 'Serena',
        systemPrompt: 'Speak warmly and clearly with calm conversational pacing.',
      },
      notes: 'Documented Replicate open-weights Qwen3-TTS preset ($0.02/1k input characters).',
    },
    'xai/grok-tts:text-to-speech': {
      title: 'Expressive xAI Grok TTS announcement',
      settings: 'MP3 · Voice: eve · Speed 1.0× · Documented route',
      input: {
        prompt:
          'Good morning! Every speech route now reports exact per-character list pricing before you submit a single request.',
        voice: 'eve',
        speed: 1,
        outputFormat: 'mp3',
      },
      notes:
        'Documented xAI Grok TTS preset comparing official xAI and fal ($0.015/1k characters on both).',
    },
    'minimax/speech-2.8-hd:text-to-speech': {
      title: 'MiniMax Speech 2.8 HD studio voiceover',
      settings: 'MP3 · Voice: English_expressive_narrator · Speed 1.0× · Documented route',
      input: {
        prompt:
          'From concept to final cut, compare MiniMax, fal, Pika, and Replicate side by side on the exact same Speech 2.8 HD model.',
        voice: 'English_expressive_narrator',
        speed: 1,
        outputFormat: 'mp3',
      },
      notes:
        'Documented MiniMax Speech 2.8 HD preset comparing Pika ($0.085/1k) against MiniMax, fal, and Replicate ($0.10/1k).',
    },
    'minimax/speech-2.8-turbo:text-to-speech': {
      title: 'MiniMax Speech 2.8 Turbo fast narration',
      settings: 'MP3 · Voice: English_CalmWoman · Speed 1.0× · Documented route',
      input: {
        prompt:
          'High-throughput voice synthesis built for responsive interactive agents and rapid iteration.',
        voice: 'English_CalmWoman',
        speed: 1,
        outputFormat: 'mp3',
      },
      notes:
        'Documented MiniMax Speech 2.8 Turbo preset comparing Pika ($0.051/1k) against MiniMax, fal, and Replicate ($0.06/1k).',
    },
    'bytedance/seed-tts-3.0:text-to-speech': {
      title: 'ByteDance Seed TTS 3.0 tagged voiceover',
      settings: 'MP3 · Voice: stokie_en · Speed 1.0× · Documented route',
      input: {
        prompt:
          '[confident] Every route, region, and per-character tariff stays visible before your generation starts.',
        voice: 'stokie_en',
        speed: 1,
        outputFormat: 'mp3',
        systemPrompt: 'Warm, clear studio narration.',
      },
      notes:
        'Documented ByteDance Seed TTS 3.0 preset across BytePlus Voice Singapore, BytePlus Voice Europe, and fal ($0.02/1k characters).',
    },
    'bytedance/seed-audio-1.5:text-to-audio': {
      title: 'A rainy evening at the piano',
      settings: 'MP3 · Music and ambience',
      input: {
        prompt:
          '[A gentle piano melody over rain on glass. A distant train passes, then the music fades out. No vocals.]',
        outputFormat: 'mp3',
      },
      notes:
        'Describe music, dialogue and sound effects for one mixed track, or generate each separately.',
    },
    'bytedance/seed-audio-1.5:text-to-speech': {
      title: 'Seed Audio 1.5 zero-shot voice & scene narration',
      settings: 'MP3 · Speed 1.0× · Optional 1–6 vocal refs · Documented route',
      input: {
        prompt:
          'A calm, confident studio host speaks clearly in American English: "Welcome to OpenGen. Upload a clean 2 to 30 second voice clip in references to clone vocal timbre across official BytePlus ModelArk and fal routes."',
        speed: 1,
        outputFormat: 'mp3',
      },
      notes:
        'Documented ByteDance Seed Audio 1.5 preset across BytePlus ModelArk Singapore and fal ($0.15/output minute, up to 6 minutes). Attach 1–6 audio references for zero-shot vocal cloning or 1 image reference.',
    },
    'elevenlabs/eleven-v4:text-to-speech': {
      title: 'Eleven v4 expressive launch voiceover',
      settings: 'MP3 · Voice: George · Official route live-verified',
      input: {
        prompt:
          '[excited] Compare official ElevenLabs, Runway, fal, and Pika on the exact same Eleven v4 model before you synthesize your script.',
        voice: 'George',
        outputFormat: 'mp3',
      },
      notes:
        'Eleven v4 preset comparing live-verified official ElevenLabs ($0.08/1k) with documented Runway ($0.05/1k), fal ($0.08/1k), and Pika ($0.084/1k) routes.',
    },
    'elevenlabs/eleven-v4-turbo:text-to-speech': {
      title: 'Eleven v4 Turbo low-latency narration',
      settings: 'MP3 · Voice: George · Official route live-verified',
      input: {
        prompt:
          'Fast, expressive speech synthesis with transparent multi-provider pricing across ElevenLabs, Runway, fal, and Pika.',
        voice: 'George',
        outputFormat: 'mp3',
      },
      notes:
        'Eleven v4 Turbo preset comparing live-verified official ElevenLabs ($0.04/1k) with documented Runway ($0.03/1k), fal ($0.04/1k), and Pika ($0.042/1k) routes.',
    },
    'elevenlabs/eleven-v3:text-to-speech': {
      title: 'Eleven v3 expressive tag narration',
      settings: 'MP3 · Voice: George · Official route live-verified',
      input: {
        prompt:
          '[whispers] Pay close attention to the per-character spread across providers before launching your next campaign.',
        voice: 'George',
        outputFormat: 'mp3',
      },
      notes:
        'Eleven v3 preset comparing live-verified official ElevenLabs ($0.08/1k) with documented fal ($0.10/1k) and Runway ($0.20/1k) routes.',
    },
    'elevenlabs/multilingual-v2:text-to-speech': {
      title: 'Eleven Multilingual v2 global narrator',
      settings: 'MP3 · Voice: George · Speed 1.0× · Official route live-verified',
      input: {
        prompt:
          'Consistent, lifelike narration across global launches with clear published pricing from ElevenLabs, fal, Pika, and Runway.',
        voice: 'George',
        speed: 1,
        outputFormat: 'mp3',
      },
      notes:
        'Eleven Multilingual v2 preset comparing live-verified official ElevenLabs ($0.08/1k) with documented fal ($0.10/1k), Pika ($0.105/1k), and Runway ($0.20/1k) routes.',
    },
    'elevenlabs/turbo-v2.5:text-to-speech': {
      title: 'Eleven Turbo v2.5 rapid voice read',
      settings: 'MP3 · Voice: George · Speed 1.0× · Official route live-verified',
      input: {
        prompt:
          'Low-latency speech synthesis ready for quick voice previews and real-time voice prompts.',
        voice: 'George',
        speed: 1,
        outputFormat: 'mp3',
      },
      notes:
        'Eleven Turbo v2.5 preset comparing live-verified official ElevenLabs ($0.04/1k) with documented fal ($0.05/1k) and Pika ($0.053/1k) routes.',
    },
    'elevenlabs/flash-v2.5:text-to-speech': {
      title: 'Eleven Flash v2.5 ultra-low-latency voice',
      settings: 'MP3 · Voice: George · Speed 1.0× · Live-verified route',
      input: {
        prompt:
          'Ultra-low-latency conversational speech synthesis built for real-time voice agents and instant audio previews.',
        voice: 'George',
        speed: 1,
        outputFormat: 'mp3',
      },
      notes:
        'Live-verified official ElevenLabs Flash v2.5 preset ($0.04/1k; up to 40,000 characters per request).',
    },
    // === 3D Generation Models ===
    'tripo/tripo-h3.5:text-to-3d': {
      title: 'Ceramic stoneware mug (.glb)',
      settings: 'GLB · Textured · PBR enabled · Default topology',
      input: {
        prompt:
          'Hand-crafted matte blue stoneware ceramic mug with a curved handle, clean studio game asset.',
        outputFormat: 'glb',
      },
      result: {
        src: '/playground-examples/tripo-h3-5-mug.glb',
        thumbnail: '/playground-examples/tripo-h3-5-mug.webp',
        publishedAt: '2026-12-25',
        description:
          'Verified Tripo H3.5 interactive glTF 2.0 (.glb) 3D model of a hand-crafted matte blue stoneware ceramic mug with curved handle and PBR textures',
        kind: '3d',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen 3D preview generated via fal-undisclosed/tripo-tripo-h3.5 (2026-12-25) and web-optimized to pure glTF 2.0.',
    },
    'tripo/tripo-h3.1:text-to-3d': {
      title: 'Weathered brass lantern (.glb)',
      settings: 'GLB · Triangle mesh · Textured',
      input: {
        prompt: 'Vintage weathered brass camp lantern with clear glass panes and carry handle.',
        outputFormat: 'glb',
      },
      result: {
        src: '/playground-examples/tripo-h3-1-lantern.glb',
        thumbnail: '/playground-examples/tripo-h3-1-lantern.webp',
        publishedAt: '2026-12-25',
        description:
          'Verified Tripo H3.1 interactive glTF 2.0 (.glb) 3D model of a vintage weathered brass camp lantern with carry handle and warm lantern panes',
        kind: '3d',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen 3D preview generated via fal-undisclosed/tripo-tripo-h3.1 (2026-12-25) and web-optimized to pure glTF 2.0.',
    },
    'meshy/meshy-7.5:text-to-3d': {
      title: 'Friendly utility robot (.glb)',
      settings: 'GLB · Textured · PBR materials',
      input: {
        prompt:
          'Compact friendly utility robot standing in neutral rest pose, smooth enamel panels and dark matte joints.',
        outputFormat: 'glb',
      },
      result: {
        src: '/playground-examples/meshy-7-5-robot.glb',
        thumbnail: '/playground-examples/meshy-7-5-robot.webp',
        publishedAt: '2026-12-25',
        description:
          'Verified Meshy 7.5 interactive glTF 2.0 (.glb) 3D model of a compact friendly utility robot with enamel panels and dark matte joints',
        kind: '3d',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen 3D preview generated via fal-undisclosed/meshy-meshy-7.5 (2026-12-25) and web-optimized to pure glTF 2.0.',
    },
    'meshy/meshy-7-retexture:3d-retexture': {
      title: 'Brushed bronze mug retexture (.glb)',
      settings: 'GLB · Source .glb mesh + material prompt',
      input: {
        prompt:
          'Weathered brushed bronze metal with subtle patina and realistic PBR roughness maps.',
        outputFormat: 'glb',
      },
      result: {
        src: '/playground-examples/meshy-7-retexture-bronze-mug.glb',
        thumbnail: '/playground-examples/meshy-7-retexture-bronze-mug.webp',
        publishedAt: '2026-12-25',
        description:
          'Verified Meshy 7 Retexture interactive glTF 2.0 (.glb) 3D model retexturing the stoneware mug mesh into weathered brushed bronze with PBR patina',
        kind: '3d',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen 3D preview generated via fal-undisclosed/meshy-meshy-7-retexture (2026-12-25) from the Tripo H3.5 mug mesh. Attach a workspace .glb mesh in Playground to retexture your own asset.',
    },
    'meshy/meshy-rigging:3d-rig': {
      title: 'Humanoid explorer auto-rig (.glb)',
      settings: 'GLB · 24-joint skeleton · Source .glb mesh',
      input: {
        outputFormat: 'glb',
      },
      result: {
        src: '/playground-examples/meshy-rigging-explorer.glb',
        thumbnail: '/playground-examples/meshy-rigging-explorer.webp',
        publishedAt: '2026-12-25',
        description:
          'Verified Meshy Rigging interactive glTF 2.0 (.glb) auto-rigged humanoid explorer character mesh with a 24-joint skeletal armature and animation clip',
        kind: '3d',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen 3D preview generated via fal-undisclosed/meshy-meshy-rigging (2026-12-25) with 24 skeleton joints and animation clip. Upload a humanoid .glb mesh in Playground to auto-rig your own character.',
    },
    'bytedance/seed3d-3.0:image-to-3d': {
      title: 'Pour-over coffee dripper (.glb)',
      settings: 'GLB · Single or multi-view reference images',
      input: {
        outputFormat: 'glb',
      },
      result: {
        src: '/playground-examples/seed3d-3-0-dripper.glb',
        thumbnail: '/playground-examples/seed3d-3-0-dripper.webp',
        publishedAt: '2026-12-25',
        description:
          'Verified ByteDance Seed3D 3.0 interactive glTF 2.0 (.glb) 3D reconstruction of a fluted ceramic pour-over coffee dripper from a studio product reference photo',
        kind: '3d',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen Seed3D 3.0 preview generated via fal-undisclosed/bytedance-seed3d-3.0 (2026-12-25) from a studio product photo. Upload reference images in Playground before generating.',
    },
    'tencent/hunyuan-3d-3.6:text-to-3d': {
      title: 'Carved walnut studio stool (.glb)',
      settings: 'GLB · Textured PBR mesh',
      input: {
        prompt:
          'Minimalist hand-turned walnut wood three-legged studio stool with warm matte grain.',
        outputFormat: 'glb',
      },
      result: {
        src: '/playground-examples/hunyuan-3d-3-6-stool.glb',
        thumbnail: '/playground-examples/hunyuan-3d-3-6-stool.webp',
        publishedAt: '2026-12-25',
        description:
          'Verified Tencent Hunyuan 3D 3.6 interactive glTF 2.0 (.glb) 3D model of a minimalist hand-turned walnut wood three-legged studio stool',
        kind: '3d',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen 3D preview generated via replicate-undisclosed/tencent-hunyuan-3d-3.6 (2026-12-25) and web-optimized to pure glTF 2.0.',
    },
    'tencent/hunyuan-3d-3.1-pro:text-to-3d': {
      title: 'Carved granite garden lantern (.glb)',
      settings: 'GLB · Pro geometry · Textured',
      input: {
        prompt: 'Traditional carved granite garden lantern with subtle moss detail, clean 3D prop.',
        outputFormat: 'glb',
      },
      result: {
        src: '/playground-examples/hunyuan-3d-3-1-pro-lantern.glb',
        thumbnail: '/playground-examples/hunyuan-3d-3-1-pro-lantern.webp',
        publishedAt: '2026-12-25',
        description:
          'Verified Tencent Hunyuan 3D 3.1 Pro interactive glTF 2.0 (.glb) 3D model of a traditional carved granite garden lantern with subtle moss texture',
        kind: '3d',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen 3D preview generated via fal-undisclosed/tencent-hunyuan-3d-3.1-pro (2026-12-25) and web-optimized to pure glTF 2.0.',
    },
    'tencent/hunyuan-3d-3.1-rapid:text-to-3d': {
      title: 'Rapid geometry-only canvas backpack (.glb)',
      settings: 'GLB · Geometry-only (texture off) · Rapid generation',
      input: {
        prompt:
          'Compact canvas hiking backpack with leather straps and brass buckles, clean studio geometry.',
        outputFormat: 'glb',
        texture: false,
      },
      result: {
        src: '/playground-examples/hunyuan-3d-3-1-rapid-backpack-geo.glb',
        thumbnail: '/playground-examples/hunyuan-3d-3-1-rapid-backpack-geo.webp',
        publishedAt: '2026-12-25',
        description:
          'Verified Tencent Hunyuan 3D 3.1 Rapid interactive glTF 2.0 (.glb) white clay geometry-only 3D mesh of a buckled canvas hiking backpack',
        kind: '3d',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen 3D preview generated via fal-undisclosed/tencent-hunyuan-3d-3.1-rapid (2026-12-25) in geometry-only GLB mode (texture: false / enable_geometry: true; prompt <= 200 chars). Use Hunyuan 3D 3.1 Pro for textured .glb output.',
    },
    'hyper3d/rodin-2.5:text-to-3d': {
      title: 'Mid-century ceramic table lamp (.glb)',
      settings: 'GLB · Rodin 2.5 geometry & PBR',
      input: {
        prompt: 'Mid-century ceramic table lamp with pleated linen shade and brushed brass neck.',
        outputFormat: 'glb',
      },
      result: {
        src: '/playground-examples/rodin-2-5-lamp.glb',
        thumbnail: '/playground-examples/rodin-2-5-lamp.webp',
        publishedAt: '2026-12-25',
        description:
          'Verified Hyper3D Rodin 2.5 interactive glTF 2.0 (.glb) 3D model of a mid-century ceramic table lamp with pleated linen shade and brass neck',
        kind: '3d',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen 3D preview generated via fal-undisclosed/hyper3d-rodin-2.5 (2026-12-25) and web-optimized to pure glTF 2.0.',
    },
    'hyper3d/rodin-2.5-fast:text-to-3d': {
      title: 'Fast burr coffee grinder (.glb)',
      settings: 'GLB · Fast geometry mode',
      input: {
        prompt: 'Compact hand-crank burr coffee grinder in matte emerald steel and walnut knob.',
        outputFormat: 'glb',
      },
      result: {
        src: '/playground-examples/rodin-2-5-fast-grinder.glb',
        thumbnail: '/playground-examples/rodin-2-5-fast-grinder.webp',
        publishedAt: '2026-12-25',
        description:
          'Verified Hyper3D Rodin 2.5 Fast interactive glTF 2.0 (.glb) 3D model of a compact hand-crank burr coffee grinder in matte emerald steel and walnut',
        kind: '3d',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen 3D preview generated via fal-undisclosed/hyper3d-rodin-2.5-fast (2026-12-25) and web-optimized to pure glTF 2.0.',
    },
    'hyper3d/rodin-2:text-to-3d': {
      title: 'Antique pocket brass compass (.glb)',
      settings: 'GLB · Multi-provider Rodin 2',
      input: {
        prompt:
          'Antique pocket brass compass with hinged lid and engraved dial, detailed game asset.',
        outputFormat: 'glb',
      },
      result: {
        src: '/playground-examples/rodin-2-compass.glb',
        thumbnail: '/playground-examples/rodin-2-compass.webp',
        publishedAt: '2026-12-25',
        description:
          'Verified Hyper3D Rodin 2 interactive glTF 2.0 (.glb) 3D model of an antique pocket brass compass with hinged lid and engraved dial',
        kind: '3d',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen 3D preview generated via byteplus-modelark-ap-southeast-1/hyper3d-rodin-2 (2026-12-25) and web-optimized to pure glTF 2.0.',
    },
    'hyper3d/rigging:3d-rig': {
      title: 'Utility robot skeletal auto-rig (.glb)',
      settings: 'GLB · Source .glb mesh',
      input: {
        outputFormat: 'glb',
      },
      result: {
        src: '/playground-examples/hyper3d-rigging-robot.glb',
        thumbnail: '/playground-examples/hyper3d-rigging-robot.webp',
        publishedAt: '2026-12-25',
        description:
          'Verified Hyper3D Rigging interactive glTF 2.0 (.glb) skeletal auto-rigged utility robot character mesh with preserved skin bindings',
        kind: '3d',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen 3D preview generated via fal-undisclosed/hyper3d-rigging (2026-12-25) from the Meshy 7.5 utility robot mesh. Attach a character .glb mesh in Playground to rig your own asset.',
    },
    'microsoft/trellis-2:image-to-3d': {
      title: 'Open-weights ceramic dripper (.glb)',
      settings: 'GLB · 512 resolution · MIT open weights',
      input: {
        outputFormat: 'glb',
        resolution: '512',
      },
      result: {
        src: '/playground-examples/trellis-2-dripper.glb',
        thumbnail: '/playground-examples/trellis-2-dripper.webp',
        publishedAt: '2026-12-25',
        description:
          'Verified Microsoft TRELLIS 2 interactive glTF 2.0 (.glb) 3D mesh reconstruction of a ceramic pour-over dripper at 512 resolution under MIT open weights',
        kind: '3d',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen 3D preview generated via fal-undisclosed/microsoft-trellis-2 (2026-12-25) at 512 resolution. Upload a clean object photo in Playground to reconstruct your own .glb mesh.',
    },
    'speridlabs/idol:image-to-3d': {
      title: 'Stylized explorer Gaussian point cloud (.glb)',
      settings: 'GLB · Apache-2.0 open weights · Point cloud',
      input: {
        outputFormat: 'glb',
      },
      result: {
        src: '/playground-examples/idol-explorer.glb',
        thumbnail: '/playground-examples/idol-explorer.webp',
        publishedAt: '2026-12-25',
        description:
          'Verified Sperid Labs Idol glTF 2.0 (.glb) 3D point-cloud preview reconstructed from a stylized explorer portrait under Apache-2.0 open weights',
        kind: '3d',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen 3D preview generated via fal-undisclosed/speridlabs-idol (2026-12-25; upstream KHR_gaussian_splatting converted to 60k-point standard glTF 2.0 POINTS for browser viewing). Use Sperid Labs Idol Max for a textured polygon mesh.',
    },
    'speridlabs/idol-max:image-to-3d': {
      title: 'High-detail explorer character mesh (.glb)',
      settings: 'GLB · High-detail image-to-3D',
      input: {
        outputFormat: 'glb',
      },
      result: {
        src: '/playground-examples/idol-max-explorer.glb',
        thumbnail: '/playground-examples/idol-max-explorer.webp',
        publishedAt: '2026-12-25',
        description:
          'Verified Sperid Labs Idol Max interactive glTF 2.0 (.glb) full-body textured 3D character mesh reconstructed from an explorer reference portrait',
        kind: '3d',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified OpenGen 3D preview generated via fal-undisclosed/speridlabs-idol-max (2026-12-25). Attach a character reference image in Playground to generate your own textured character mesh.',
    },
    // === Interactive World Models ===
    'google/genie-4:world-session': {
      title: 'Sunlit coastal village interactive world',
      settings: '720p · 24 fps · 60s default cap (120s max) · Audio on',
      input: {
        prompt:
          'Open Mediterranean coastal village with cobblestone alleys, sunlit limestone steps, gentle ocean breeze, and warm afternoon light.',
        resolution: '720p',
        maxDurationSeconds: 60,
      },
      result: {
        src: '/playground-examples/google-genie-4-village.mp4',
        thumbnail: '/playground-examples/google-genie-4-village.webp',
        publishedAt: '2026-12-25',
        description:
          'Verified Google Genie 4 720p interactive session clip with native stereo audio overlooking a sunlit Mediterranean coastal village terrace and turquoise sea cliffs',
        kind: 'video',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified live WebSocket session capture from google-undisclosed/google-genie-4 (2026-12-25, 1280×720 with 48 kHz stereo audio). Click Start interactive session to reserve a hold and launch your own.',
    },
    'alibaba/abot-world-0:world-session': {
      title: 'Sunlit sandstone ruins interactive world',
      settings: '704p · Apache-2.0 · 60s default cap',
      input: {
        prompt:
          'Sunlit ancient sandstone ruins with overgrown stone columns, scattered golden coins, and an explorer standing at the archway.',
        resolution: '704p',
        maxDurationSeconds: 60,
      },
      result: {
        src: '/playground-examples/abot-world-0-ruins.mp4',
        thumbnail: '/playground-examples/abot-world-0-ruins.webp',
        publishedAt: '2026-12-25',
        description:
          'Verified Alibaba ABot World 0 704p interactive WebRTC session clip showing sunlit sandstone ruins with overgrown columns and a third-person explorer',
        kind: 'video',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified live WebRTC capture from fal-undisclosed/alibaba-abot-world-0 (2026-12-25, 1280×704 silent stream from ABot World 0 built-in ruins scene). Click Start interactive session to launch your own.',
    },
    'vast/eden-live-14b-game:world-session': {
      title: 'Lava crossing cavern live world (14B)',
      settings: '480p · 10s minimum · 60s default cap',
      input: {
        prompt:
          'First-person volcanic cavern crossing over glowing molten lava with dark basalt stepping stones and distant stone arches.',
        resolution: '480p',
        maxDurationSeconds: 60,
      },
      result: {
        src: '/playground-examples/eden-live-14b-lava-cavern.mp4',
        thumbnail: '/playground-examples/eden-live-14b-lava-cavern.webp',
        publishedAt: '2026-12-25',
        description:
          'Verified VAST Eden Live 14B 480p interactive WebRTC session clip from the built-in first-person lava cavern stepping-stone world',
        kind: 'video',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified live WebRTC capture from fal-undisclosed/vast-eden-live-14b-game (2026-12-25, 832×480 silent stream from VAST Eden Live playable lava crossing scene). Click Start interactive session to launch your own.',
    },
    'vast/eden-live-5b-game:world-session': {
      title: 'Lava crossing cavern live world (5B)',
      settings: '704p · 10s minimum · 60s default cap',
      input: {
        prompt:
          'First-person volcanic cavern crossing over glowing molten lava with dark basalt stepping stones and cavernous rock arches.',
        resolution: '704p',
        maxDurationSeconds: 60,
      },
      result: {
        src: '/playground-examples/eden-live-5b-lava-cavern.mp4',
        thumbnail: '/playground-examples/eden-live-5b-lava-cavern.webp',
        publishedAt: '2026-12-25',
        description:
          'Verified VAST Eden Live 5B 704p interactive WebRTC session clip from the built-in first-person lava cavern stepping-stone world',
        kind: 'video',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified live WebRTC capture from fal-undisclosed/vast-eden-live-5b-game (2026-12-25, 1280×704 silent stream from VAST Eden Live playable lava crossing scene). Click Start interactive session to launch your own.',
    },
    'minimax/h3-max-director:world-session': {
      title: 'Rain-washed neon night market world',
      settings: '768p · 16:9 · 60s minimum · Audio on',
      input: {
        prompt:
          'Rain-washed neon night market with glowing lanterns, puddles reflecting warm amber light, and narrow covered passages.',
        resolution: '768p',
        aspectRatio: '16:9',
        maxDurationSeconds: 60,
      },
      result: {
        src: '/playground-examples/minimax-h3-max-director-market.mp4',
        thumbnail: '/playground-examples/minimax-h3-max-director-market.webp',
        publishedAt: '2026-12-25',
        description:
          'Verified MiniMax H3 Max Director 768p interactive WebRTC session clip with native audio tracking through a rain-washed lantern-lit night market',
        kind: 'video',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified live WebRTC capture from fal-undisclosed/minimax-h3-max-director (2026-12-25, 1344×768 with native audio and live prompt steering). Click Start interactive session to launch your own.',
    },
    'minimax/h3-max-reference-director:world-session': {
      title: 'Sunlit stone storefront reference world',
      settings: '480p · 16:9 · 60s minimum · Audio on',
      input: {
        prompt:
          'Smooth forward camera track approaching the referenced sunlit stone European storefront with warm limestone trim and glass windows.',
        resolution: '480p',
        aspectRatio: '16:9',
        maxDurationSeconds: 60,
      },
      result: {
        src: '/playground-examples/minimax-h3-max-ref-director-storefront.mp4',
        thumbnail: '/playground-examples/minimax-h3-max-ref-director-storefront.webp',
        publishedAt: '2026-12-25',
        description:
          'Verified MiniMax H3 Max Reference Director 480p interactive WebRTC session clip with native audio tracking smoothly toward a referenced sunlit stone storefront',
        kind: 'video',
      },
      badgeLabel: 'Verified preview',
      notes:
        'Verified live WebRTC capture from fal-undisclosed/minimax-h3-max-reference-director (2026-12-25, 832×480 with native audio grounded on an uploaded architectural storefront photo). Attach seed imagery in Playground before starting.',
    },
    'robbyant/lingbot-world-2:world-session': {
      title: 'Alpine lake & lone willow world (CC BY-NC-SA 4.0)',
      settings: '960p · Non-commercial research only · 60s default cap',
      input: {
        prompt:
          'Serene sunlit alpine lake with a lone green willow tree rising from calm mirror water and snow-capped mountain peaks under bright clouds.',
        resolution: '960p',
        maxDurationSeconds: 60,
      },
      result: {
        src: '/playground-examples/lingbot-world-2-alpine-lake.mp4',
        thumbnail: '/playground-examples/lingbot-world-2-alpine-lake.webp',
        publishedAt: '2026-12-25',
        description:
          'Verified Robbyant LingBot World 2 960p interactive WebRTC session clip showing a sunlit alpine lake with a lone willow tree and mountain horizon (CC BY-NC-SA 4.0)',
        kind: 'video',
      },
      badgeLabel: 'Verified preview',
      license: 'CC BY-NC-SA 4.0 — non-commercial research only',
      notes:
        'Verified live WebRTC capture from fal-undisclosed/robbyant-lingbot-world-2 (2026-12-25, 1664×960 silent stream from LingBot World 2 built-in alpine lake scene). Non-commercial research-only license (CC BY-NC-SA 4.0).',
    },
  };

export function adaptExampleInputForOperation(
  entry: PlaygroundExampleEntry,
  modelId: string,
  operation: Operation,
): GenerateInput['input'] {
  const definition = getGenerationDefinition(modelId, operation);
  if (!definition) return structuredClone(entry.input);
  const allowed = new Set<string>([
    ...definition.commonArguments,
    ...definition.modelSpecificArguments,
  ]);
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(entry.input)) {
    if (allowed.has(key) && value !== undefined) {
      next[key] = structuredClone(value);
    }
  }
  if (
    next.aspectRatio !== undefined &&
    (((operation === 'text-to-image' || operation === 'text-to-video') &&
      next.aspectRatio === 'source') ||
      !definition.capabilities.aspectRatios.includes(String(next.aspectRatio)))
  ) {
    delete next.aspectRatio;
  }
  if (
    next.resolution !== undefined &&
    !definition.capabilities.resolutions.includes(String(next.resolution))
  ) {
    delete next.resolution;
  }
  if (typeof next.duration === 'number') {
    const durCaps = definition.capabilities.duration;
    if (
      !durCaps ||
      next.duration < durCaps.minimum ||
      next.duration > durCaps.maximum ||
      (durCaps.integer && !Number.isInteger(next.duration))
    ) {
      delete next.duration;
    }
  } else if (next.duration === 'auto' && !definition.capabilities.duration?.auto) {
    delete next.duration;
  }

  const merged: Record<string, unknown> = {
    ...generationRequestDefaults(definition),
    ...next,
  };
  if (merged.size !== undefined) {
    delete merged.resolution;
    delete merged.aspectRatio;
  }
  return merged as GenerateInput['input'];
}

export function getPlaygroundExample(
  modelId: string,
  operation?: Operation,
): PlaygroundExampleEntry | undefined {
  if (operation) {
    if (isAudioTask(operation)) {
      const { references: _r, sourceVideo: _s, ...input } = audioTaskExample(operation);
      return {
        title: audioTaskLabels[operation],
        settings: 'Audio',
        input,
        notes: getGenerationDefinition(modelId, operation)?.notices[0] ?? '',
      };
    }
    const exact = playgroundExamples[`${modelId}:${operation}`];
    if (exact) return exact;
  }
  const prefix = `${modelId}:`;
  const fallbackKey = (Object.keys(playgroundExamples) as `${string}:${Operation}`[]).find((key) =>
    key.startsWith(prefix),
  );
  if (!fallbackKey) return undefined;
  const fallback = playgroundExamples[fallbackKey];
  if (!fallback) return undefined;
  if (!operation) return fallback;
  return {
    ...fallback,
    input: adaptExampleInputForOperation(fallback, modelId, operation),
  };
}
