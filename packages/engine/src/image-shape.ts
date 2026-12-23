import type { MeasuredInput } from './input-media-rules.js';

/**
 * How wide the first reference is for one unit of height. Undefined when it could not be measured,
 * and before the files are measured.
 */
export function firstReferenceShape(
  measuredInputs: readonly MeasuredInput[] | undefined,
): number | undefined {
  const first = measuredInputs?.find(({ path }) => path === 'references[0].asset');
  return first?.width && first.height ? first.width / first.height : undefined;
}

/** The one of these shapes, such as 16:9 or 2048x1152, that is nearest to a picture. */
export function nearestShape(names: readonly string[], shape: number): string {
  const distance = (name: string) => {
    const [width, height] = name.split(/[:x]/).map(Number);
    return Math.abs(Math.log(width! / height! / shape));
  };
  return names.reduce((best, name) => (distance(name) < distance(best) ? name : best));
}
