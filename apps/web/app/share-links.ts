// Keep campaign URLs stable and unambiguous. All targets are canonical, never other aliases.
export const reverseVideoSharePath = '/reverse';
const reverseVideo = '/skills/reverse-video';
const seedance = '/bytedance/seedance-2.6';

/** Where guessed sign-up and sign-in addresses lead. The root proxy sends these with a temporary redirect. */
export const signInEntryPath = '/start';

export const shareRedirects: ReadonlyMap<string, string> = new Map([
  [reverseVideoSharePath, reverseVideo],
  ['/skills/reverse', reverseVideo],
  ['/play', '/playground'],
  ['/seedance', seedance],
  ['/signup', signInEntryPath],
  ['/sign-up', signInEntryPath],
  ['/register', signInEntryPath],
  ['/login', signInEntryPath],
  ['/signin', signInEntryPath],
  ['/sign-in', signInEntryPath],
  // Explicit Markdown twins only for destinations with a published Markdown page.
  [reverseVideoSharePath + '.md', reverseVideo + '.md'],
  ['/skills/reverse.md', reverseVideo + '.md'],
  ['/seedance.md', seedance + '.md'],
]);
