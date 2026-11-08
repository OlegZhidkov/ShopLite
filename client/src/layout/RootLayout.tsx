import { Link, Outlet, ScrollRestoration } from 'react-router';
import { AuthProvider, useAuth } from '../auth/AuthProvider.tsx';
import { CartCountProvider } from '../cart/CartCountProvider.tsx';
import { useDocumentTitle } from '../lib/document-title.ts';
import { Header } from './Header.tsx';

function Unavailable() {
  const { retry } = useAuth();
  useDocumentTitle('Unavailable');

  return (
    <section role="alert">
      <h1>ShopLite is unavailable</h1>
      <p>We could not reach the store. Please try again.</p>
      <button type="button" onClick={retry}>
        Retry
      </button>
    </section>
  );
}

function Content() {
  const { status } = useAuth();
  return <main>{status === 'unavailable' ? <Unavailable /> : <Outlet />}</main>;
}

/** Root layout: providers, header and the current page. */
export function RootLayout() {
  return (
    <AuthProvider>
      <CartCountProvider>
        <Header />
        <Content />
        {/* Scrolls to the top on new pages and restores the position on Back/Forward. */}
        <ScrollRestoration />
      </CartCountProvider>
    </AuthProvider>
  );
}

/** Shown for rendering errors inside the layout. Never displays the error itself. */
export function AppErrorPage() {
  useDocumentTitle('Something went wrong');

  return (
    <section>
      <h1>Something went wrong</h1>
      <p>Please reload the page or try again later.</p>
      <Link to="/">Back to the catalogue</Link>
    </section>
  );
}

/** Shown if the layout itself fails to render. */
export function RootErrorPage() {
  return (
    <main>
      <AppErrorPage />
    </main>
  );
}
