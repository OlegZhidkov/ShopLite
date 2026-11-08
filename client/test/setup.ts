import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// jsdom does not implement scrolling; the router's scroll restoration calls it.
Object.defineProperty(window, 'scrollTo', { value: () => undefined, writable: true, configurable: true });

afterEach(() => {
  cleanup();
  window.sessionStorage.clear();
});
