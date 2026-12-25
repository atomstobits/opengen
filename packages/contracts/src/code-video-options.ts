/** Fixed limits and choices of code to video, shared by the website and the servers. */
export const CODE_VIDEO_MAX_SCRIPT_CHARS = 200_000;
export const CODE_VIDEO_MAX_IMAGES = 10;
export const CODE_VIDEO_MAX_SECONDS = 30;
export const CODE_VIDEO_FPS = 24;
export const codeVideoResolutions = ['480p', '720p', '1080p'] as const;
export const codeVideoRatios = ['16:9', '9:16', '1:1', '4:3', '3:4'] as const;
/** What a video comes with. These files are for download only: nothing plays or shows them. */
export const codeVideoFiles: Readonly<Record<string, { name: string; extension: string }>> = {
  'text/x-python': { name: 'Blender script', extension: 'py' },
  'application/x-blender': { name: 'Blender file', extension: 'blend' },
};
/** Everything the model may read and write in one run, over all its attempts. */
export const CODE_VIDEO_INPUT_TOKEN_LIMIT = 200_000;
export const CODE_VIDEO_OUTPUT_TOKEN_LIMIT = 64_000;
/** Once a render has started, at least this much GPU time is charged. */
export const CODE_VIDEO_MIN_RENDER_SECONDS = 60;

/** GPU time a run may use over all its renders: two minutes per second of video, 10 to 50 minutes. */
export function codeVideoRenderLimitSeconds(videoSeconds: number): number {
  return Math.min(3000, Math.max(600, Math.ceil(videoSeconds) * 120));
}

/** Pixels of the video. A resolution names the shorter side; both sides are even. */
export function codeVideoSize(
  resolution: string,
  ratio: string,
): { width: number; height: number } {
  const short = Number.parseInt(resolution, 10);
  const [across = 1, down = 1] = ratio.split(':').map(Number);
  const even = (value: number) => 2 * Math.round(value / 2);
  return across >= down
    ? { width: even((short * across) / down), height: short }
    : { width: short, height: even((short * down) / across) };
}

/** A complete, small scene: a cube turns once in front of the camera. */
export const CODE_VIDEO_EXAMPLE_SCRIPT = `import math
import bpy

scene = bpy.context.scene
bpy.ops.mesh.primitive_cube_add(size=2)
cube = bpy.context.object
cube.keyframe_insert("rotation_euler", frame=scene.frame_start)
cube.rotation_euler.z = math.tau
cube.keyframe_insert("rotation_euler", frame=scene.frame_end)

bpy.ops.object.light_add(type="AREA", location=(4, -4, 6))
bpy.context.object.data.energy = 900
bpy.context.object.data.size = 4
bpy.ops.object.camera_add(location=(6, -6, 4), rotation=(math.radians(65), 0, math.radians(45)))
scene.camera = bpy.context.object
`;
