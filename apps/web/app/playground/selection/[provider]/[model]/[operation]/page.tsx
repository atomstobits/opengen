import { PublicSignupBoundary } from '../../../../../public-signup-boundary';
import { PlaygroundScreen } from '../../../../screen';
import { playgroundTargets } from '../../../../targets';
export { metadata } from '../../../../page';

// The estimate on the page follows scheduled supplier prices.
export const revalidate = 3600;
export const dynamicParams = false;
export function generateStaticParams() {
  return playgroundTargets();
}

export default async function SelectedPlayground({
  params,
}: {
  params: Promise<{ provider: string; model: string; operation: string }>;
}) {
  const { provider, model, operation } = await params;
  return (
    <PublicSignupBoundary>
      <PlaygroundScreen query={{ model: provider + '/' + model, operation }} />
    </PublicSignupBoundary>
  );
}
