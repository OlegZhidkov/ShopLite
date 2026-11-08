import { render, type RenderResult } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import { StrictMode, type ReactNode } from 'react';
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router';
import { ApiProvider } from '../../src/api/ApiContext.tsx';
import { createApiClient, type ApiClient } from '../../src/api/client.ts';
import { RouterAccessProvider } from '../../src/routing/RouterAccess.tsx';
import { routes } from '../../src/routes.tsx';
import { createFakeServer, type FakeServer } from './fake-server.ts';

export interface Navigation {
  readonly action: 'POP' | 'PUSH' | 'REPLACE';
  readonly pathname: string;
  readonly search: string;
}

export interface RenderedApp extends RenderResult {
  readonly router: ReturnType<typeof createMemoryRouter>;
  readonly server: FakeServer;
  readonly api: ApiClient;
  readonly user: UserEvent;
  /** Every location change after the initial render, in order. */
  readonly navigations: Navigation[];
  /** Current path and query, for example "/login?next=%2Fcart". */
  location(): string;
}

export interface RenderAppOptions {
  readonly server?: FakeServer;
  readonly strict?: boolean;
  /** Test-only child routes added under the real root layout. */
  readonly extraRoutes?: RouteObject[];
}

function withExtraRoutes(extra: RouteObject[]): RouteObject[] {
  if (extra.length === 0) {
    return routes;
  }
  const [root, ...rest] = routes;
  if (root === undefined) {
    throw new Error('routes must have a root layout route');
  }
  return [{ ...root, children: [...extra, ...(root.children ?? [])] } as RouteObject, ...rest];
}

/** Renders the real route table in a memory router with the real API client on a fake server. */
export function renderApp(url = '/', options: RenderAppOptions = {}): RenderedApp {
  const server = options.server ?? createFakeServer();
  const api = createApiClient({ fetch: server.fetch });
  const router = createMemoryRouter(withExtraRoutes(options.extraRoutes ?? []), { initialEntries: [url] });
  const navigations: Navigation[] = [];
  let lastKey = router.state.location.key;
  router.subscribe((state) => {
    if (state.location.key !== lastKey) {
      lastKey = state.location.key;
      navigations.push({ action: state.historyAction, pathname: state.location.pathname, search: state.location.search });
    }
  });

  const tree: ReactNode = (
    <ApiProvider api={api}>
      <RouterAccessProvider router={router}>
        <RouterProvider router={router} />
      </RouterAccessProvider>
    </ApiProvider>
  );
  const result = render(options.strict === true ? <StrictMode>{tree}</StrictMode> : tree);

  return {
    ...result,
    router,
    server,
    api,
    user: userEvent.setup(),
    navigations,
    location: () => `${router.state.location.pathname}${router.state.location.search}`,
  };
}
