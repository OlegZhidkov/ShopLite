import type { RouteObject } from 'react-router';
import { RequireAuth } from './auth/RequireAuth.tsx';
import { AppErrorPage, RootErrorPage, RootLayout } from './layout/RootLayout.tsx';
import { NotFoundPage } from './pages/NotFoundPage.tsx';
import { PlaceholderPage } from './pages/PlaceholderPage.tsx';

/**
 * The route table (Build Specification §3.6.1), used by the browser router in
 * production and by a memory router in tests. Placeholder pages are replaced
 * in later Phase 4 steps.
 */
export const routes: RouteObject[] = [
  {
    path: '/',
    element: <RootLayout />,
    errorElement: <RootErrorPage />,
    children: [
      {
        errorElement: <AppErrorPage />,
        children: [
          { index: true, element: <PlaceholderPage title="Products" /> },
          { path: 'products/:id', element: <PlaceholderPage title="Product details" /> },
          { path: 'login', element: <PlaceholderPage title="Log in" /> },
          { path: 'register', element: <PlaceholderPage title="Register" /> },
          {
            element: <RequireAuth />,
            children: [
              { path: 'cart', element: <PlaceholderPage title="Shopping cart" /> },
              { path: 'checkout', element: <PlaceholderPage title="Checkout" /> },
              { path: 'orders', element: <PlaceholderPage title="Order history" /> },
              { path: 'orders/:id', element: <PlaceholderPage title="Order details" /> },
              { path: 'orders/:id/confirmation', element: <PlaceholderPage title="Order confirmation" /> },
            ],
          },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
];
