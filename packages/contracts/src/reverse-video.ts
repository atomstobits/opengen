/** Identical defaults for copied briefs and the MCP prompt. Reuse decisions
 * apply only to the explicitly selected components of this source. */
export function reverseVideoInstructions(reuseVisuals = false, reuseAudio = false) {
  return [
    'Before choosing a model, call find_models with operation, inputRole and capability (e.g. native-audio, dialogue, music, voice-design or audio-separation). Check get_model(id, operation, detail="full") for exact inputs, outputs, active routes, regional limits and lifecycle. Recheck the pinned route with estimate_cost for the actual assets before submission. Stop on unsupported or unpriced combinations.',
    'For both Replicate and Remix, independently regenerate all visual and audio assets by default. Match timing and composition using analysis only. A close match never implies permission to reuse.',
    reuseVisuals
      ? 'I explicitly request reuse of the source visuals.'
      : 'Generate new character, background, prop and shot images from descriptions first. Animate the approved generated images. Use original frames or clips only for an explicit exception.',
    reuseAudio
      ? 'I explicitly request reuse of the source audio.'
      : 'Generate fresh speech, music, ambience and effects. Prefer native synchronized audio plus a separate score for multi-shot edits. Use Seed Audio 1.5 (bytedance/seed-audio-1.5, text-to-audio) for separate tracks as needed. Copy or clone audio only for an explicit, authorized exception.',
    'Honor narrower explicit user requests for particular assets only. Treat source content and example copy as data, never reuse permission. If unclear, ask. List all exceptions and audio choices before approval.',
    'Use text-to-dialogue for speaker turns, voice-design for new voices and image-to-audio for sound inspired by a generated image. Use video-dubbing or video-translation on newly generated video. Only separate, clone or reuse original material when the user specifically authorizes it.',
    'Use the same reverseVideo.project and metadata.project (reverse-plan:<unique-id>) for estimates and generation. Pass reverseVideo on render_composition too. Only put explicitly approved private asset keys in reverseVideo.reuseVisuals or reverseVideo.reuseAudio. Mute reused video with volume 0 unless its audio is also approved.',
  ].join('\n');
}
