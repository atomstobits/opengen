import { webEdition } from '@opengen/web-edition';
import { webEditionPages } from '@opengen/web-edition/pages';

export const metadata = webEdition.feedbackMetadata;

export default function FeedbackPage() {
  const Page = webEditionPages.FeedbackPage;
  return <Page />;
}
