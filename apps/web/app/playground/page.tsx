import { pageMetadata } from '../seo';
import { PublicSignupBoundary } from '../public-signup-boundary';
import { PlaygroundScreen } from './screen';

export const metadata = pageMetadata({
  title: 'Image, Video & Audio Playground | OpenGen',
  description:
    'Choose a model, describe your idea and create an image, video, or audio generation through your OpenGen workspace.',
  path: '/playground',
  noindex: true,
});

// This public, query-free entry point never reads request or workspace state.
// The proxy directs links with selections to the validated, dynamic renderer.
export default function PlaygroundPage() {
  return (
    <PublicSignupBoundary>
      <PlaygroundScreen query={{}} />
    </PublicSignupBoundary>
  );
}
