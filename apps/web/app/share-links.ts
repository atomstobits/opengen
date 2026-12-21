// Keep campaign URLs stable and unambiguous. All targets are canonical, never other aliases.
export const reverseVideoSharePath = '/reverse';
const reverseVideo = '/skills/reverse-video';
const seedance = '/bytedance/seedance-2.6';

export const shareRedirects: ReadonlyMap<string, string> = new Map([
  [reverseVideoSharePath, reverseVideo],
  ['/skills/reverse', reverseVideo],
  ['/play', '/playground'],
  ['/seedance', seedance],
  // Explicit Markdown twins only for destinations with a published Markdown page.
  [reverseVideoSharePath + '.md', reverseVideo + '.md'],
  ['/skills/reverse.md', reverseVideo + '.md'],
  ['/seedance.md', seedance + '.md'],
]);
