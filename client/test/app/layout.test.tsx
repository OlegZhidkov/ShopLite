import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ALICE, createFakeServer } from '../helpers/fake-server.ts';
import { harnessRoutes } from '../helpers/harness.tsx';
import { renderApp } from '../helpers/render-app.tsx';

/** Layout, routing, history and page titles (Build Specification §3.6.1). */

describe('header', () => {
  it('has a main navigation landmark with the catalogue, cart and orders', async () => {
    renderApp('/');

    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Catalogue' })).toHaveAttribute('href', '/');
    expect(within(nav).getByRole('link', { name: 'Cart' })).toHaveAttribute('href', '/cart');
    expect(within(nav).getByRole('link', { name: 'Orders' })).toHaveAttribute('href', '/orders');
    expect(within(screen.getByRole('banner')).getByRole('link', { name: 'ShopLite' })).toHaveAttribute('href', '/');
  });

  it('marks the current page in the navigation', async () => {
    const server = createFakeServer();
    server.on('GET', '/auth/me', { status: 200, body: { customer: ALICE } });
    renderApp('/orders', { server });

    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(await within(nav).findByRole('link', { name: 'Orders' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: 'Catalogue' })).not.toHaveAttribute('aria-current');
  });

  it('anonymous visitors get Log in and Register links', async () => {
    renderApp('/');

    const banner = screen.getByRole('banner');
    expect(await within(banner).findByRole('link', { name: 'Log in' })).toHaveAttribute('href', '/login');
    expect(within(banner).getByRole('link', { name: 'Register' })).toHaveAttribute('href', '/register');
  });
});

describe('routing and history', () => {
  it('clicking a link adds a history entry and Back returns', async () => {
    const app = renderApp('/');
    await within(screen.getByRole('banner')).findByRole('link', { name: 'Log in' });

    await app.user.click(within(screen.getByRole('banner')).getByRole('link', { name: 'Register' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Register' })).toBeInTheDocument();
    expect(app.navigations).toEqual([{ action: 'PUSH', pathname: '/register', search: '' }]);

    await app.router.navigate(-1);
    expect(await screen.findByRole('heading', { level: 1, name: 'Products' })).toBeInTheDocument();
    expect(app.navigations.at(-1)?.action).toBe('POP');
  });

  it('scrolls to the top on a new page', async () => {
    const scrollTo = vi.spyOn(window, 'scrollTo');
    const app = renderApp('/');
    await within(screen.getByRole('banner')).findByRole('link', { name: 'Log in' });
    scrollTo.mockClear();

    await app.user.click(within(screen.getByRole('banner')).getByRole('link', { name: 'Register' }));

    await waitFor(() => {
      expect(scrollTo).toHaveBeenCalledWith(0, 0);
    });
  });

  it.each([
    ['/', 'Products'],
    ['/login', 'Log in'],
    ['/register', 'Register'],
  ])('%s sets the page title', async (path, title) => {
    renderApp(path);

    expect(await screen.findByRole('heading', { level: 1, name: title })).toBeInTheDocument();
    expect(document.title).toBe(`${title} – ShopLite`);
  });
});

describe('not found and errors', () => {
  it('a product page takes its title from the product', async () => {
    renderApp('/products/3');

    expect(await screen.findByRole('heading', { level: 1, name: 'Product not found' })).toBeInTheDocument();
    expect(document.title).toBe('Product not found – ShopLite');
  });

  it.each(['/no/such/page', '/products', '/orders/7/other'])('%s shows the not-found page', async (path) => {
    renderApp(path);

    expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to the catalogue' })).toHaveAttribute('href', '/');
    expect(document.title).toBe('Page not found – ShopLite');
  });

  it('a rendering error shows a generic page without internal details', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      renderApp('/test-throws', { extraRoutes: harnessRoutes });

      expect(await screen.findByRole('heading', { level: 1, name: 'Something went wrong' })).toBeInTheDocument();
      expect(document.body.textContent).not.toMatch(/secret|srv|\.ts/);
      expect(screen.getByRole('link', { name: 'Back to the catalogue' })).toBeInTheDocument();
    } finally {
      consoleError.mockRestore();
    }
  });
});
