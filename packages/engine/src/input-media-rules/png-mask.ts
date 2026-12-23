import type { InputMediaRule } from '../input-media-rules.js';

/** For a supplier whose page says that the mask is a PNG. */
export const pngMask =
  (supplier: string): NonNullable<InputMediaRule['check']> =>
  (manifest) => {
    const mask = manifest.find(({ path }) => path === 'mask');
    return mask && mask.mediaType !== 'image/png'
      ? {
          path: 'mask',
          message: `${supplier} takes a mask only as a PNG. Save input.mask as a PNG with the areas to edit transparent.`,
        }
      : undefined;
  };
