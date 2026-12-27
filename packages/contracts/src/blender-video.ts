export interface BlenderVideoWish {
  brief?: string;
  duration?: number | string;
  aspectRatio?: string;
  resolution?: string;
}

/** What to paste into Claude, ChatGPT or Codex. The website, its Markdown and MCP all use it. */
export function blenderVideoPrompt(wish: BlenderVideoWish, origin: string): string {
  const base = origin.replace(/\/$/, '');
  const brief = wish.brief?.trim();
  const settings = [
    wish.duration && `${wish.duration} seconds`,
    wish.aspectRatio,
    wish.resolution,
  ].filter(Boolean);
  return [
    `Make a video with a Blender script, using OpenGen MCP (${base}/mcp).`,
    `Follow the blender-video skill: ${base}/skills/blender-video/SKILL.md (MCP resource opengen://skills/blender-video).`,
    '',
    brief ? `The video: ${brief}` : 'Ask me what the video should show.',
    ...(settings.length ? [`Settings: ${settings.join(', ')}`] : []),
    '',
    'Write the script yourself. Check it for free with check_blender_script, look at the pictures and repair what is wrong. Repeat until they show what I asked for.',
    'Then call estimate_cost, show me the pictures and the price, and call generate only after I say yes.',
  ].join('\n');
}
