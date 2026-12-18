import { PlaygroundScreen } from '../screen';
export { metadata } from '../page';

export default async function PlaygroundSelection({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return <PlaygroundScreen query={await searchParams} />;
}
