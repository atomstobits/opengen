import { PublicSignupBoundary } from '../../public-signup-boundary';
import { PlaygroundScreen } from '../screen';
export { metadata } from '../page';

export default async function PlaygroundSelection({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <PublicSignupBoundary>
      <PlaygroundScreen query={await searchParams} />
    </PublicSignupBoundary>
  );
}
