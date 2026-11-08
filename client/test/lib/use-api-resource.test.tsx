import { act, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { ApiError } from '../../src/api/client.ts';
import { useApiResource } from '../../src/lib/use-api-resource.ts';

/** Stale success and stale error responses never replace the current key's result. */

interface Pending {
  readonly key: string;
  readonly signal: AbortSignal;
  resolve(value: string): void;
  reject(err: unknown): void;
}

function setup() {
  const pending: Pending[] = [];
  let setKey: (key: string) => void = () => undefined;
  let reload: () => void = () => undefined;

  function Probe() {
    const [key, set] = useState('a');
    setKey = set;
    const resource = useApiResource(key, (signal) => {
      return new Promise<string>((resolve, reject) => {
        // Deliberately ignores the abort signal: responses arrive anyway.
        pending.push({ key, signal, resolve, reject });
      });
    });
    reload = resource.reload;
    const text =
      resource.status === 'ready'
        ? `ready:${resource.data}`
        : resource.status === 'error'
          ? `error:${resource.error instanceof ApiError ? resource.error.code : 'other'}`
          : 'loading';
    return <p>{text}</p>;
  }

  render(<Probe />);
  const find = (key: string, index = 0): Pending => {
    const match = pending.filter((p) => p.key === key)[index];
    if (match === undefined) {
      throw new Error(`no request for ${key}`);
    }
    return match;
  };
  return {
    pending,
    find,
    setKey: (k: string) => {
      act(() => {
        setKey(k);
      });
    },
    reload: () => {
      act(() => {
        reload();
      });
    },
  };
}

const state = () => screen.getByRole('paragraph').textContent;

/** Runs a step and lets the resulting promise callbacks and renders finish. */
async function settle(step: () => void): Promise<void> {
  await act(async () => {
    step();
    await Promise.resolve();
  });
}

describe('useApiResource', () => {
  it('starts loading and shows the result', async () => {
    const t = setup();
    expect(state()).toBe('loading');

    await settle(() => {
      t.find('a').resolve('A');
    });
    expect(state()).toBe('ready:A');
  });

  it('a changed key goes back to loading and aborts the previous request', async () => {
    const t = setup();
    await settle(() => {
      t.find('a').resolve('A');
    });

    t.setKey('b');
    expect(state()).toBe('loading');
    expect(t.find('a').signal.aborted).toBe(true);
  });

  it('a stale success never replaces the current result', async () => {
    const t = setup();
    t.setKey('b');
    await settle(() => {
      t.find('b').resolve('B');
    });

    await settle(() => {
      t.find('a').resolve('A');
    });
    expect(state()).toBe('ready:B');
  });

  it('a stale error never replaces the current result', async () => {
    const t = setup();
    t.setKey('b');
    await settle(() => {
      t.find('b').resolve('B');
    });

    await settle(() => {
      t.find('a').reject(new ApiError(500, 'INTERNAL_ERROR', 'x'));
    });
    expect(state()).toBe('ready:B');
  });

  it('a stale response never ends the current loading state', async () => {
    const t = setup();
    t.setKey('b');

    await settle(() => {
      t.find('a').resolve('A');
    });
    expect(state()).toBe('loading');
    await settle(() => {
      t.find('a').reject(new ApiError(500, 'INTERNAL_ERROR', 'x'));
    });
    expect(state()).toBe('loading');

    await settle(() => {
      t.find('b').resolve('B');
    });
    expect(state()).toBe('ready:B');
  });

  it('shows an error for the current key', async () => {
    const t = setup();

    await settle(() => {
      t.find('a').reject(new ApiError(404, 'NOT_FOUND', 'x'));
    });
    expect(state()).toBe('error:NOT_FOUND');
  });

  it('ignores an abort rejection', async () => {
    const t = setup();
    t.setKey('b');

    await settle(() => {
      t.find('a').reject(new DOMException('aborted', 'AbortError'));
    });
    expect(state()).toBe('loading');
  });

  it('reload fetches again; the earlier request for the same key is stale', async () => {
    const t = setup();
    await settle(() => {
      t.find('a').reject(new ApiError(500, 'INTERNAL_ERROR', 'x'));
    });

    t.reload();
    expect(state()).toBe('loading');
    await settle(() => {
      t.find('a', 1).resolve('A2');
    });
    expect(state()).toBe('ready:A2');
  });

  it('returning to an earlier key fetches it again rather than reusing a stale result', async () => {
    const t = setup();
    await settle(() => {
      t.find('a').resolve('A1');
    });
    t.setKey('b');
    t.setKey('a');

    expect(state()).toBe('loading');
    await settle(() => {
      t.find('a', 1).resolve('A2');
    });
    expect(state()).toBe('ready:A2');
  });
});
