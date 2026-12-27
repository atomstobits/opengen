---
name: blender-video
description: Make a video by writing a Blender Python script yourself. OpenGen checks the script for free, sends back pictures and measured problems, then renders it on a GPU once the user approves the price. Use for logo reveals, animated charts, product turns, 3D titles and diagrams, or to render a Blender script the user already has. Needs no local Blender.
---

# Make a video with a Blender script

You write the scene as a Python script. OpenGen ([`/mcp`](https://opengen.dev/mcp) or REST `/v1/*` on https://opengen.dev) runs it in Blender 5.2, shows you what it looks like, and renders the video. The user pays only for GPU time, and nothing until you render. This skill is version 0.1.6. Never ask the user to install Blender.

A script is the right tool when the picture must be exact: words, numbers, logos, charts, products made of simple shapes, diagrams, abstract loops. For filmed people, animals or places, use a video model instead (`find_models` with `operation: "text-to-video"`).

## 1. Settle what the video shows

Take these from the request, and ask only about what is missing and changes the result:

- What is seen, what moves, and the exact words and numbers.
- Length: 1 to 30 whole seconds. Default 5.
- `resolution`: `480p`, `720p` or `1080p` (default). `aspectRatio`: `16:9` (default), `9:16`, `1:1`, `4:3` or `3:4`.
- The video has no sound. Add a track later with `render_composition`.

## 2. Write the script

What it gets:

- An empty scene: no camera, no light, no objects. `bpy`, `bmesh`, `mathutils` and `numpy` are there.
- The numbers `WIDTH`, `HEIGHT`, `FPS` (24) and `FRAMES`. Frame 1 is the first, `FRAMES` the last.
- Blender's own font, and these, by full path: `/usr/share/fonts/opentype/inter/Inter-Bold.otf` (also `-Regular`, `-Medium`, `-SemiBold`, `-Black`), `/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf`, `/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf`, and `/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc` for Chinese, Japanese and Korean. Load one with `bpy.data.fonts.load(path)`.
- No internet, no other files. Build logos and pictures from curves, meshes and text in the script.

What it must do:

- Add something to look at, a light and a camera, and set `bpy.context.scene.camera`.
- Work out every key frame from `FRAMES` and `FPS`, so that the movement fills the whole length.
- Only build the scene. Do not render, save, quit, or set the size, the frame range, the engine or the samples: OpenGen sets them after the script.
- Use a fixed seed for `random`.

What often goes wrong in Blender 5:

- Find shader nodes by type, not by name: `next(n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED')`.
- The Principled inputs are now called `Transmission Weight`, `Coat Weight`, `Emission Color` and so on.
- `use_auto_smooth` is gone. Use `bpy.ops.object.shade_smooth_by_angle()`.
- `action.fcurves` is gone too. Set `bpy.context.preferences.edit.keyframe_new_interpolation_type` before you add key frames.
- Operators that need an open window fail. Change `bpy.data` directly where you can.
- The default view transform, AgX, makes white look grey. For a bright, clean look or exact brand colors, set `scene.view_settings.view_transform = 'Standard'`.

Keep the render cheap, because the user pays by the second: simple shapes with bevelled edges and good light look better than heavy ones. Volumes, layers of glass, hair and more than two million faces are slow.

## 3. Check it for free, and look

Call `check_blender_script` with `script`, `duration`, `resolution`, `aspectRatio`, a new `idempotencyKey` and `waitMs: 25000`. Over REST it is `POST /v1/media/check-script`. A check takes two to three minutes. While it is running, call `media_task_get` with its `id`.

**`passed: false`:** `problem` has the error, its line and what to change. Repair the script and check again.

**`passed: true`:** you get up to eleven pictures in one image, row by row in the order of `pictures`: frames from the whole length first, then three close together that show the fastest movement. They are small and noisy previews, which is not a fault. If your chat does not show the image, open `contactSheetUrl`. If you cannot see pictures at all, say so and give the user the link.

Read `notes`. They are measured: words that are cut off, too small, covered or never seen, black or empty pictures, a video that stands still, a slow scene. Then look for yourself, as a client who sees only the pictures:

- Is everything there that the user asked for, spelled and counted right?
- Is the subject found at once, large enough, and whole during the entire move?
- Does the light give it shape, without large black, white or flat areas?
- Does anything float, cut through something else, or jump?

Fix the weakest points and check again. Two or three rounds are usual. Stop when the pictures show what the user asked for, or when a round no longer makes them better, and keep the best version. A workspace that never had credit has 10 checks, every other one has 50 in 24 hours, so do not check a script that you did not change.

## 4. Agree on the price, then render

1. Call `estimate_cost` with `modelId: "opengen/blender-render"`, `operation: "code-to-video"`, `billing: "managed"` and `input: { script, duration, resolution, aspectRatio }`, with the same values as in the check.
2. Show the user the best picture sheet, the estimated price and `recommendedMaxCostMicros`. GPU time costs $4.00 an hour by the second, with a minimum of 60 seconds. Wait for a clear yes.
3. Call `generate` with the same input, that `maxCostMicros`, and one `idempotencyKey` that you keep. If the workspace has no credit, use the top-up tool or link that the reply names.
4. Follow the job with `job_get`. It says how many frames are done. If the reply to `generate` was lost, call `job_get` with the same `idempotencyKey`. Never use a new key to recover: that could start a second paid render.

## 5. Hand it over

Give the user a link to each file in `outputs`: the video, the script and the Blender file, which opens in Blender for changes by hand. Say what it cost, and when the links expire.

For a change, edit the script, check it, and ask again before you render. For sound, put the video and an audio track together with `render_composition`.

If the render fails, the job says why. A script that needs too long is the usual reason: remove volumes and glass, use less geometry, check again, and ask before the next render. A failed render costs the GPU time it used, at least 60 seconds. A failure on OpenGen's side costs nothing.

## If you should not write the script

If the user would rather have OpenGen's models write it, use `anthropic/claude-opus-5.6`, `openai/gpt-6.3-astra` or `openai/gpt-6.2-astra` with `input.prompt` and the same operation. They write, look and correct by themselves, and the user pays for their tokens as well. The [guide](https://opengen.dev/docs/guides/code-to-video) compares both ways.
