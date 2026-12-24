/**
 * The letters of a short sign-in code. Consonants only, so none looks like a digit and no code spells
 * a word.
 */
export const userCodeLetters = 'BCDFGHJKLMNPQRSTVWXZ';
const userCodePattern = new RegExp(`^[${userCodeLetters}]{8}$`);

/**
 * Reads a short sign-in code however a person typed it. Returns it as the terminal shows it, such as
 * `WDJB-MJHT`, or null if it cannot be a code.
 */
export function readUserCode(typed: string): string | null {
  const letters = typed.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return userCodePattern.test(letters) ? `${letters.slice(0, 4)}-${letters.slice(4)}` : null;
}
