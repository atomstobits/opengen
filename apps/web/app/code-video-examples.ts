import type { PlaygroundExampleEntry } from './playground-example-data';

/** The whole script behind the Blender Render example, short enough to read in the Playground. */
const hexagonScript = String.raw`import math
import bpy

scene = bpy.context.scene


def material(name, color, metallic, roughness):
    result = bpy.data.materials.new(name)
    result.use_nodes = True
    surface = result.node_tree.nodes["Principled BSDF"].inputs
    surface["Base Color"].default_value = (*color, 1)
    surface["Metallic"].default_value = metallic
    surface["Roughness"].default_value = roughness
    return result


def light(location, size, power, color):
    bpy.ops.object.light_add(type="AREA", location=location)
    lamp = bpy.context.object
    lamp.data.size, lamp.data.energy, lamp.data.color = size, power, color
    lamp.constraints.new("TRACK_TO").target = hexagon


# The floor and the copper hexagon with soft edges.
bpy.ops.mesh.primitive_plane_add(size=80)
bpy.context.object.data.materials.append(material("Floor", (0.012, 0.014, 0.018), 0, 0.28))
bpy.ops.mesh.primitive_cylinder_add(
    vertices=6, radius=1.2, depth=0.5, location=(0, 0, 1.3), rotation=(math.pi / 2, 0, 0)
)
hexagon = bpy.context.object
hexagon.data.materials.append(material("Copper", (0.85, 0.36, 0.2), 1, 0.3))
edges = hexagon.modifiers.new("Soft edges", "BEVEL")
edges.width, edges.segments = 0.07, 5

# A dark room, a warm light from the left, a blue one from behind and a soft one above.
scene.world = bpy.data.worlds.new("Dark")
scene.world.use_nodes = True
scene.world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.004, 0.005, 0.008, 1)
light((-6, -6, 5), 5, 1800, (1, 0.84, 0.68))
light((5, 3, 4), 3, 900, (0.5, 0.7, 1))
light((1, -11, 7), 7, 1400, (1, 0.95, 0.9))

bpy.ops.object.camera_add(location=(0, -9, 2.4))
camera = scene.camera = bpy.context.object
camera.data.lens = 55
camera.constraints.new("TRACK_TO").target = hexagon

# It turns while the camera moves closer.
for frame, turn, distance in ((scene.frame_start, -50, -10), (scene.frame_end, 25, -7.6)):
    hexagon.rotation_euler.z = math.radians(turn)
    hexagon.keyframe_insert("rotation_euler", frame=frame)
    camera.location.y = distance
    camera.keyframe_insert("location", frame=frame)
`;

/** One prompt, one run, nothing edited. The files here are smaller copies of the results. */
export const codeVideoExamples: Record<`${string}:code-to-video`, PlaygroundExampleEntry> = {
  'anthropic/claude-opus-5.6:code-to-video': {
    title: 'Paper boat on a lake at sunrise',
    settings: '720p · 3 seconds · 16:9',
    input: {
      prompt: 'A small paper boat sails across a calm lake at sunrise, soft waves, warm light.',
      resolution: '720p',
      duration: 3,
      aspectRatio: '16:9',
    },
    result: {
      src: '/playground-examples/claude-opus-5-6-paper-boat.mp4',
      thumbnail: '/playground-examples/claude-opus-5-6-paper-boat.webp',
      publishedAt: '2026-12-26',
      description: 'A white paper boat on calm water with the sun low behind hills',
      kind: 'video',
    },
    badgeLabel: 'Verified preview',
    notes: 'Claude Opus 5.6 wrote the Blender script from this one sentence.',
  },
  'openai/gpt-6.3-astra:code-to-video': {
    title: 'Perfume bottle with a title',
    settings: '1080p · 5 seconds · 16:9',
    input: {
      prompt:
        'A premium product shot. A square perfume bottle of clear glass with amber liquid and a brushed gold cap stands on wet black stone. The camera glides slowly around it while a warm light sweeps across the glass. In the last second the words NOIR ELIXIR stand in thin gold letters behind the bottle.',
      resolution: '1080p',
      duration: 5,
      aspectRatio: '16:9',
    },
    result: {
      src: '/playground-examples/gpt-6-3-astra-perfume.mp4',
      thumbnail: '/playground-examples/gpt-6-3-astra-perfume.webp',
      publishedAt: '2026-12-26',
      description: 'A glass perfume bottle glowing amber between the words NOIR and ELIXIR',
      kind: 'video',
    },
    badgeLabel: 'Verified preview',
    notes: 'GPT-6.3 Astra wrote the Blender script. The preview is a smaller copy of the result.',
  },
  'openai/gpt-6.2-astra:code-to-video': {
    title: '3D bar chart with exact numbers',
    settings: '1080p · 5 seconds · 16:9',
    input: {
      prompt:
        'An animated 3D bar chart for a company update, bright and clean. Monthly sign-ups: January 120, February 180, March 260, April 410, May 640. The bars rise one after another, each with its number on top and the month below. The title reads Sign-ups 2026. The camera ends on May, the highest bar, in a stronger color.',
      resolution: '1080p',
      duration: 5,
      aspectRatio: '16:9',
    },
    result: {
      src: '/playground-examples/gpt-6-2-astra-chart.mp4',
      thumbnail: '/playground-examples/gpt-6-2-astra-chart.webp',
      publishedAt: '2026-12-26',
      description:
        'A 3D bar chart titled Sign-ups 2026 with bars from 120 in January to 640 in May',
      kind: 'video',
    },
    badgeLabel: 'Verified preview',
    notes: 'GPT-6.2 Astra wrote the Blender script. The preview is a smaller copy of the result.',
  },
  'opengen/blender-render:code-to-video': {
    title: 'Copper hexagon from a short script',
    settings: '1080p · 5 seconds · 16:9',
    input: { script: hexagonScript, resolution: '1080p', duration: 5, aspectRatio: '16:9' },
    result: {
      src: '/playground-examples/blender-render-hexagon.mp4',
      thumbnail: '/playground-examples/blender-render-hexagon.webp',
      publishedAt: '2026-12-26',
      description: 'A brushed copper hexagon turning on a dark floor',
      kind: 'video',
    },
    badgeLabel: 'Verified preview',
    notes: 'Your own script, so only GPU time is charged. The preview is a smaller copy.',
  },
};
