import { getDictionary } from '@/lib/prefs';
import { ApiReference } from '@/components/ApiReference';

export const metadata = { title: 'API reference' };

/**
 * The HTTP API reference for this instance. The document is generated from the
 * API's own route table and served to signed-in users, so the page shows
 * exactly what this deployment can do.
 */
export default async function DocsPage() {
  const dict = await getDictionary();
  return (
    <section className="docs-page" aria-label={dict.docs.title} data-testid="docs-page">
      <ApiReference />
    </section>
  );
}
