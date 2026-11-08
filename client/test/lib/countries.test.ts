import { describe, expect, it } from 'vitest';
// Read as text: the server package is outside the client's TypeScript project.
import serverSource from '../../../server/src/domain/countries.ts?raw';
import { COUNTRIES, countryName } from '../../src/lib/countries.ts';

/** The approved country list (Build Specification §3.4): the frontend uses the same list as the API. */

function serverCountries(): { code: string; name: string }[] {
  return [...serverSource.matchAll(/\{ code: '([A-Z]{2})', name: '([^']+)' \}/g)].map((m) => ({ code: m[1] ?? '', name: m[2] ?? '' }));
}

describe('countries', () => {
  it('is exactly the server list, in the same order', () => {
    const server = serverCountries();
    expect(server).toHaveLength(10);
    expect(COUNTRIES).toEqual(server);
  });

  it('names a known code', () => {
    expect(countryName('GB')).toBe('United Kingdom');
  });

  it('shows an unknown code as received', () => {
    expect(countryName('XX')).toBe('XX');
    expect(countryName('gb')).toBe('gb');
  });
});
