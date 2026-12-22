// The negotiation proxy cannot read the Next.js data cache. Hand Markdown
// requests to a route handler and leave HTML lookup to the server page.
export const SKILL_GALLERY_TAG = 'published-skill-examples-v1';
export const galleryPaths =
  /^\/skills(?:\/reverse-video(?:\/examples(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)?)?)?(?:\.md|\/)?$/;
