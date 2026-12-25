/** Every file type a generation can deliver, with the ending of its stored file. */
export const outputExtensions = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'model/gltf-binary': 'glb',
  'text/x-python': 'py',
  'application/x-blender': 'blend',
} as const;
export type OutputMediaType = keyof typeof outputExtensions;
export type OutputExtension = (typeof outputExtensions)[OutputMediaType];

export const outputMediaTypes = Object.fromEntries(
  Object.entries(outputExtensions).map(([mediaType, extension]) => [extension, mediaType]),
) as Record<OutputExtension, OutputMediaType>;

/** For use inside a regular expression: `png|jpg|…`. */
export const outputExtensionPattern = Object.values(outputExtensions).join('|');

/** Source text has no signature, so it is checked for what it must not contain. */
export function isSourceText(bytes: Uint8Array): boolean {
  if (!bytes.byteLength || bytes.byteLength > 1_000_000 || bytes.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}
/** A Blender file starts with its name, or with the mark of the compression Blender uses. */
export function isBlenderFile(bytes: Uint8Array): boolean {
  const starts = (mark: readonly number[]) => mark.every((byte, index) => bytes[index] === byte);
  return starts([...Buffer.from('BLENDER')]) || starts([0x28, 0xb5, 0x2f, 0xfd]);
}
