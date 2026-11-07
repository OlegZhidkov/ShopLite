import { expect, test } from '@playwright/test';

test('health endpoint reports ok', async ({ request }) => {
  const res = await request.get('/api/v1/health');

  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ status: 'ok' });
});
