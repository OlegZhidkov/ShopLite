import { useDocumentTitle } from '../lib/document-title.ts';

/** Temporary page for routes that later Phase 4 steps implement. */
export function PlaceholderPage({ title }: { readonly title: string }) {
  useDocumentTitle(title);

  return (
    <section>
      <h1>{title}</h1>
      <p>This page is not available yet.</p>
    </section>
  );
}
