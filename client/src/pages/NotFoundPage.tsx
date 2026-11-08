import { Link } from 'react-router';
import { useDocumentTitle } from '../lib/document-title.ts';

export function NotFoundPage() {
  useDocumentTitle('Page not found');

  return (
    <section>
      <h1>Page not found</h1>
      <p>The page you are looking for does not exist.</p>
      <Link to="/">Back to the catalogue</Link>
    </section>
  );
}
