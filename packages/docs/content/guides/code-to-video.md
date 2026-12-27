---
slug: code-to-video
path: /docs/guides/code-to-video
section: guides
order: 10
title: Code to Video API & MCP with Blender on a GPU | OpenGen
h1: Make a video with code and Blender
description: Claude Opus 5.6 or GPT Astra writes a Blender scene from your description, or you send your own script. OpenGen renders it on a GPU for $4.00 an hour, by the second.
summary: Describe a scene and a model writes the Blender script for it, or send a script that you or your own assistant wrote. OpenGen renders it on a GPU and returns the video, the script and the Blender file. You pay for tokens at the model maker's list price and for GPU time by the second.
agentPrompt: |
  Help me make a video with Blender through OpenGen ({{ORIGIN}}).
  1. Decide who writes the script. If you can write Blender Python yourself, write it, try it for free with check_blender_script until the pictures are right, and use the model opengen/blender-render with input.script, so that I pay for GPU time only. Otherwise use anthropic/claude-opus-5.6, openai/gpt-6.3-astra or openai/gpt-6.2-astra with input.prompt.
  2. Read the inputs with get_model, detail="full" and operation="code-to-video".
  3. Run estimate_cost. Show me the estimated price and recommendedMaxCostMicros. Ask for approval before using generate.
  4. Save one idempotencyKey, submit once and follow the job with job_get. Give me the links to the video, the script and the Blender file.
keywords:
  - code-to-video API
  - Blender API
  - Blender MCP
  - check Blender script
  - Blender Rendering on a GPU
  - Claude Opus 5.6
  - GPT Astra
  - 3D animation
  - motion graphics
schemaType: HowTo
supportedOperation: code-to-video
reviewedAt: 2026-12-26
mcpTopic: generation
---

Use `code-to-video` for logo reveals, animated charts, product turns and other scenes that must be exact. Text stays readable, numbers stay correct, and you can change one detail and render again. For filmed people and places, use [text to video](/docs/guides/text-to-video).

![A glass perfume bottle glowing amber between the words NOIR and ELIXIR](/playground-examples/gpt-6-3-astra-perfume.mp4 'GPT-6.3 Astra wrote this Blender scene from one prompt. 5 seconds at 1080p, $0.81 for tokens and GPU time.')

## 1. Choose who writes the script

| Model                                         | Who writes the script                                | You pay for         |
| --------------------------------------------- | ---------------------------------------------------- | ------------------- |
| [Claude Opus 5.6](/anthropic/claude-opus-5.6) | Claude, from your prompt                             | Tokens and GPU time |
| [GPT-6.3 Astra](/openai/gpt-6.3-astra)        | GPT, from your prompt                                | Tokens and GPU time |
| [GPT-6.2 Astra](/openai/gpt-6.2-astra)        | GPT, from your prompt                                | Tokens and GPU time |
| [Blender Render](/opengen/blender-render)     | You, or the assistant that you already use, over MCP | GPU time            |

The first three need `input.prompt`. They also take up to 10 pictures in `input.references`, for example a logo, and an earlier script in `input.script` that they change as you ask. Blender Render takes `input.script` only.

A video is 1 to 30 seconds long at 24 frames a second, in `480p`, `720p` or `1080p`, and in `16:9`, `9:16`, `1:1`, `4:3` or `3:4`. It has no sound. Add a track with [render_composition](/docs/media-processing).

![A 3D bar chart titled Sign-ups 2026 with bars from 120 in January to 640 in May](/playground-examples/gpt-6-2-astra-chart.mp4 'GPT-6.2 Astra made this chart from five numbers in the prompt. The numbers stand in the script, so you can change one and render again.')

## 2. Write a script yourself

OpenGen runs the script in Blender 5.2 and renders with Cycles. It sets the size, the frame rate and the number of frames from your request, so the script does not have to. A script needs a camera, light and something to look at. It can read the order from the variables `WIDTH`, `HEIGHT`, `FPS` and `FRAMES`:

```python tab="scene.py"
import math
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
```

Scripts run on a machine without internet access. They cannot download files, start programs or keep anything for the next job.

For text, Blender's own font works without a path. The machine also has Inter, Liberation and Noto, for example `/usr/share/fonts/opentype/inter/Inter-Bold.otf` and, for Chinese, Japanese and Korean, `/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc`. Load one with `bpy.data.fonts.load(path)`.

### Check your script for free

Try the script before you render it. OpenGen builds the scene in the same Blender version, on a machine without a GPU, and answers in two to three minutes. Over MCP, your assistant sees the pictures in the chat, so it can improve the script by itself.

```bash tab="cURL"
curl -sS -X POST "{{ORIGIN}}/v1/media/check-script" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: check-$(uuidgen)" \
  -H "Prefer: wait=25" \
  -d "$(jq -n --rawfile script scene.py '{script: $script, duration: 5, resolution: "1080p", aspectRatio: "16:9"}')"
```

```json tab="MCP"
{
  "tool": "check_blender_script",
  "arguments": {
    "script": "import bpy\n...",
    "duration": 5,
    "resolution": "1080p",
    "aspectRatio": "16:9",
    "idempotencyKey": "check-hexagon-1",
    "waitMs": 25000
  }
}
```

If the check is still running, read it with `GET /v1/media/tasks/{id}` or `media_task_get`. A finished check has:

| Field      | What it tells you                                                                                                                              |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `passed`   | Whether the script can become a video                                                                                                          |
| `problem`  | The error with its line, and what to change                                                                                                    |
| `notes`    | What was measured: words that are cut off, too small, covered or never seen, black or empty pictures, a video that stands still, a heavy scene |
| `pictures` | Up to 11: eight from the whole length, and three close together where most changes. One image shows them all                                   |

The notes are measured by a program, so they find mistakes but do not judge taste. Look at the pictures too. Then send the same script, length, resolution and aspect ratio to `generate`.

A workspace that never had credit gets 10 checks. Every other workspace gets 50 checks in 24 hours, also when its balance is zero now.

![A brushed copper hexagon turning on a dark floor](/playground-examples/blender-render-hexagon.mp4 'A script of about 50 lines, rendered with Blender Render. 5 seconds at 1080p, $0.08 for 76 seconds of GPU time. In the Playground, choose Use script to load it.')

## 3. Estimate the cost

```bash tab="cURL"
curl -sS "{{ORIGIN}}/v1/pricing/estimate" \
  -H "Authorization: Bearer $OPENGEN_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"modelId":"anthropic/claude-opus-5.6","operation":"code-to-video","billing":"managed","input":{"prompt":"A brushed copper hexagon turns slowly on a dark floor while the camera moves closer.","duration":5,"resolution":"1080p","aspectRatio":"16:9"}}'
```

```json tab="MCP"
{
  "tool": "estimate_cost",
  "arguments": {
    "modelId": "anthropic/claude-opus-5.6",
    "operation": "code-to-video",
    "billing": "managed",
    "input": {
      "prompt": "A brushed copper hexagon turns slowly on a dark floor while the camera moves closer.",
      "duration": 5,
      "resolution": "1080p",
      "aspectRatio": "16:9"
    }
  }
}
```

The estimate is for a usual scene. The final price depends on the tokens the model uses and on how long the scene renders: glass, smoke and many lights take longer. OpenGen holds the most a job can cost when it starts and gives back the rest when it ends.

## 4. Generate and collect the files

Submit the same request to `POST /v1/generations` or MCP `generate` with your approved `maxCostMicros` and one saved `Idempotency-Key`. Follow the job with `GET /v1/generations/{id}` or `job_get`. A finished job has the video first, then the Blender script and the Blender file. To change the scene, send that script back in `input.script` with a new prompt, or edit it and render it with Blender Render.

## What you pay

GPU time costs **$4.00 an hour**, billed by the second, with a minimum of 60 seconds for a job that renders. That is one NVIDIA RTX PRO 6000 with 96 GB of memory, 20 processors and 80 GB of system memory.

| Provider | Price for one hour of the same card | What you get                                                         |
| -------- | ----------------------------------- | -------------------------------------------------------------------- |
| RunPod   | $3.69                               | Serverless. You build and run the renderer yourself.                 |
| OpenGen  | $4.00                               | Blender is set up. Send a script, or a prompt, and get a video back. |
| fal      | $4.00                               | Serverless. You build and run the renderer yourself.                 |
| Modal    | $4.50                               | Serverless. You build and run the renderer yourself.                 |
| Krea     | from $8.00                          | A machine with Blender installed. You work in Blender yourself.      |

Prices were read on 26 December 2026 from the price pages of [RunPod](https://www.runpod.io/pricing), [fal](https://fal.ai/pricing), [Modal](https://modal.com/pricing) and [Krea](https://www.krea.ai/features/gpus). RunPod also rents the card as a machine that you start and stop yourself, for $2.69. Modal's price includes the same processors and memory; the card alone is $3.39.

Tokens cost what the model maker lists, for a million tokens:

| Model                        | Input | Cached input | Written to cache | Output |
| ---------------------------- | ----- | ------------ | ---------------- | ------ |
| Claude Opus 5.6              | $4.00 | $0.20        | $5.00            | $20.00 |
| GPT-6.3 Astra, GPT-6.2 Astra | $8.00 | $0.40        | $10.00           | $40.00 |

These are the prices of our own tests on 26 December 2026, one run each, 5 seconds at 1080p:

| Scene                | Model           | Tokens | GPU time | Total | Time from prompt to video |
| -------------------- | --------------- | ------ | -------- | ----- | ------------------------- |
| Perfume bottle       | GPT-6.3 Astra   | $0.76  | $0.18    | $0.94 | 11.2 minutes              |
| Perfume bottle       | Claude Opus 5.6 | $0.69  | $0.14    | $0.84 | 10.7 minutes              |
| Perfume bottle       | GPT-6.2 Astra   | $0.30  | $0.16    | $0.46 | 8.2 minutes               |
| 3D chart             | Claude Opus 5.6 | $0.49  | $0.12    | $0.60 | 9.3 minutes               |
| 3D chart             | GPT-6.3 Astra   | $0.44  | $0.09    | $0.53 | 7.6 minutes               |
| 3D chart             | GPT-6.2 Astra   | $0.28  | $0.09    | $0.38 | 7.7 minutes               |
| Chart, edited script | Blender Render  | none   | $0.09    | $0.09 | 4.8 minutes               |

Totals are rounded from exact amounts, so they can differ from the sum by a cent. The perfume video at the top of this page is from an earlier test, which cost $0.81.

## If a script does not work

OpenGen checks a script on a cheaper machine before it uses a GPU. If the script stops with an error, or the scene has no camera or nothing in it, the model reads the reason, repairs the script and tries again. Once the check passes, the model looks at up to eleven pictures of the scene and can improve it, up to three times, before a GPU renders it. Attempts and renders add to the cost of the job, within the hold. What you pay depends on how the job ends:

| What happened                                        | What you pay                                                                                         |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| You get a video, at the first attempt or a later one | All tokens and all GPU time of the job                                                               |
| The model declined, or never got a script to work    | Tokens. The job says what went wrong                                                                 |
| Your own script failed                               | GPU time it used, at least 60 seconds. A script that fails the check before the render costs nothing |
| A machine of ours or the model maker's service broke | Nothing                                                                                              |
| You cancelled the job                                | Tokens and GPU time used until then, at least 60 seconds once a render has started                   |

These are the rules for jobs. [Checking your own script first](#check-your-script-for-free) is always free. Because a failed check inside a job is free too, OpenGen accepts no more scripts from a workspace on a day when 20 of them have failed the check.

## Privacy

Your prompt, pictures and script go through [OpenRouter](https://openrouter.ai/privacy) to the maker of the model you choose, Anthropic or OpenAI. Anthropic keeps requests to Claude Opus 5.6 for 30 days. Blender Render sends nothing to any of them. Each script runs on its own machine that is deleted after the job. See [asset privacy](/docs/assets).
