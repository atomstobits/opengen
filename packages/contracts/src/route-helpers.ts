/**
 * Zero-Zod runtime helpers shared by public browser bundles and server code.
 * Importing from `@media-router/contracts/route-helpers` avoids pulling Zod v4
 * schemas and onboarding markdown strings into public marketing/catalog pages.
 */
export { canonicalModelId } from './model-identity';
export * from './route-features';
export { audioCapabilityLabel } from './audio';
export {
  closingNotice,
  isRetired,
  lifecycleLabel,
  routeClosesAt,
  routeRetirementNotice,
} from './lifecycle';
