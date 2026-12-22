import { cache } from 'react';
import type { SkillShowcaseExample } from '../edition-contract';
import { webEdition } from '@opengen/web-edition';
import { validUrl } from './example-paths';
import { sortByPublishedAtDesc } from './skill-examples-sort';

// A comparison needs both complete public media pairs and an attributed post.
// Keep the gallery, static paths, sitemap and Markdown on the same set of IDs.
export const skillSnapshot = cache(async () => webEdition.loadSkillExamples?.());

export function publishedExamples(
  slug = 'reverse-video',
  snapshot?: readonly SkillShowcaseExample[],
) {
  const seen = new Set<string>();
  return sortByPublishedAtDesc(snapshot ?? webEdition.getSkillExamplesSync?.(slug) ?? []).filter(
    (ex) => {
      if (ex.skillSlug !== slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(ex.id) || seen.has(ex.id))
        return false;
      if (
        ![
          ex.source.postUrl,
          ex.media.originalVideoUrl,
          ex.media.originalPosterUrl,
          ex.media.replicaVideoUrl,
          ex.media.replicaPosterUrl,
        ].every(validUrl)
      )
        return false;
      seen.add(ex.id);
      return true;
    },
  );
}
