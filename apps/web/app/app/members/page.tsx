import { notFound } from 'next/navigation';
import { webEdition } from '@opengen/web-edition';
import { Dashboard } from '../../dashboard/workspace';

export const metadata = webEdition.membersMetadata;

export default function MembersPage() {
  if (!webEdition.features.teams) notFound();
  return <Dashboard appMode initialView="members" />;
}
