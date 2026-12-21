import { webEdition } from '@opengen/web-edition';
import { webEditionPages } from '@opengen/web-edition/pages';

export const dynamic = 'force-dynamic';
export const metadata = webEdition.uploadMetadata;

export default function AppUploadPage() {
  const UploadPage = webEditionPages.UploadPage;
  return <UploadPage />;
}
