import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router';
import { ApiProvider } from './api/ApiContext.tsx';
import { createApiClient } from './api/client.ts';
import { RouterAccessProvider } from './routing/RouterAccess.tsx';
import { routes } from './routes.tsx';
import './styles.css';

const rootElement = document.getElementById('root');
if (rootElement === null) {
  throw new Error('Root element #root not found');
}

const router = createBrowserRouter(routes);
const api = createApiClient();

createRoot(rootElement).render(
  <StrictMode>
    <ApiProvider api={api}>
      <RouterAccessProvider router={router}>
        <RouterProvider router={router} />
      </RouterAccessProvider>
    </ApiProvider>
  </StrictMode>,
);
