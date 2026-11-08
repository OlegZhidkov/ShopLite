import type { RouteObject } from 'react-router';
import { RequireAuth } from './auth/RequireAuth.tsx';
import type { RouteHandle } from './routing/RouterAccess.tsx';
import { AppErrorPage, RootErrorPage, RootLayout } from './layout/RootLayout.tsx';
import { CartPage } from './pages/CartPage.tsx';
import { CataloguePage } from './pages/CataloguePage.tsx';
import { CheckoutPage } from './pages/CheckoutPage.tsx';
import { LoginPage } from './pages/LoginPage.tsx';
import { NotFoundPage } from './pages/NotFoundPage.tsx';
import { OrderConfirmationPage } from './pages/OrderConfirmationPage.tsx';
import { PlaceholderPage } from './pages/PlaceholderPage.tsx';
import { ProductPage } from './pages/ProductPage.tsx';
import { RegisterPage } from './pages/RegisterPage.tsx';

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
          { index: true, element: <CataloguePage /> },
          { path: 'products/:id', element: <ProductPage /> },
          { path: 'login', element: <LoginPage /> },
          { path: 'register', element: <RegisterPage /> },
          {
            element: <RequireAuth />,
            handle: { requiresAuth: true } satisfies RouteHandle,
            children: [
              { path: 'cart', element: <CartPage /> },
              { path: 'checkout', element: <CheckoutPage /> },
              { path: 'orders', element: <PlaceholderPage title="Order history" /> },
              { path: 'orders/:id', element: <PlaceholderPage title="Order details" /> },
              { path: 'orders/:id/confirmation', element: <OrderConfirmationPage /> },
            ],
          },
          { path: '*', element: <NotFoundPage /> },
        ],
      },
    ],
  },
];
