import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../helpers/test-app.ts';

/**
 * Builds the real production frontend (the client workspace's Vite config)
 * into a temporary directory and checks it against §8.4: no source maps, and
 * nothing in it that the Content-Security-Policy would block.
 *
 * Limitation: these are static checks of the build plus HTTP checks of how it
 * is served. Proving CSP behaviour inside a running browser needs browser
 * tests, which are out of scope until Phase 6.
 */

const REPO_ROOT = resolve(import.meta.dirname, '../../..');
const CLIENT_DIR = join(REPO_ROOT, 'client');
const VITE_BIN = join(REPO_ROOT, 'node_modules/vite/bin/vite.js');

let outDir: string;
let files: string[];
let indexHtml: string;
let t: TestApp;

function listFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)));
}

/** Every start tag in the document, with its raw attribute text. */
function startTags(html: string): { name: string; attrs: string }[] {
  return [...html.matchAll(/<([a-zA-Z][a-zA-Z0-9-]*)(\s[^>]*)?>/g)].map((m) => ({
    name: (m[1] ?? '').toLowerCase(),
    attrs: m[2] ?? '',
  }));
}

function attr(attrs: string, name: string): string | undefined {
  return new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`, 'i').exec(attrs)?.[1];
}

beforeAll(() => {
  outDir = mkdtempSync(join(tmpdir(), 'shoplite-build-'));
  execFileSync(process.execPath, [VITE_BIN, 'build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'warn'], {
    cwd: CLIENT_DIR,
    stdio: 'pipe',
  });
  files = listFiles(outDir);
  indexHtml = readFileSync(join(outDir, 'index.html'), 'utf8');
  t = createTestApp({ staticDir: outDir });
}, 120_000);

afterAll(() => {
  t.close();
  rmSync(outDir, { recursive: true, force: true });
});

describe('production frontend build', () => {
  // Guards the §8.4 hashed-asset assumption: a naming change fails here first.
  it('contains index.html and hashed assets only under /assets/', () => {
    expect(files).toContain('index.html');
    for (const file of files.filter((f) => f !== 'index.html')) {
      expect(file).toMatch(/^assets\/.+-[A-Za-z0-9_-]{8}\.[a-z0-9]+$/);
    }
  });

  it('contains no source maps', () => {
    expect(files.filter((f) => f.endsWith('.map'))).toEqual([]);
    for (const file of files) {
      expect(readFileSync(join(outDir, file), 'utf8'), file).not.toMatch(/sourceMappingURL/);
    }
  });

  describe('compatibility with the Content-Security-Policy', () => {
    it('index.html has no inline scripts, inline styles or inline event handlers', () => {
      expect(indexHtml).not.toMatch(/<style[\s>]/i);
      for (const m of indexHtml.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
        expect(attr(m[1] ?? '', 'src'), 'script without src').toBeDefined();
        expect((m[2] ?? '').trim(), 'inline script body').toBe('');
      }
      for (const { name, attrs } of startTags(indexHtml)) {
        expect(attrs, `<${name}> inline handler`).not.toMatch(/\son[a-z]+\s*=/i);
        expect(attrs, `<${name}> style attribute`).not.toMatch(/\sstyle\s*=/i);
      }
      expect(indexHtml).not.toMatch(/javascript:/i);
      expect(indexHtml).not.toMatch(/<base[\s>]/i);
    });

    it('index.html references only same-origin paths', () => {
      const urls = startTags(indexHtml).flatMap(({ attrs }) =>
        ['src', 'href'].map((name) => attr(attrs, name)).filter((v) => v !== undefined),
      );
      expect(urls.length).toBeGreaterThan(0);
      for (const url of urls) {
        expect(url, url).toMatch(/^\/(?![/\\])/);
      }
    });

    it('JavaScript needs neither eval nor a hard-coded server origin', () => {
      const scripts = files.filter((f) => f.endsWith('.js'));
      expect(scripts.length).toBeGreaterThan(0);
      for (const file of scripts) {
        const code = readFileSync(join(outDir, file), 'utf8');
        expect(code, file).not.toMatch(/\beval\(|new Function\(/);
        // API requests must be relative (same origin): no fixed server address
        // with a port, and no absolute URL to the API. (React Router itself
        // contains a bare "http://localhost" as a URL-parsing base; that is
        // never requested, so a portless host alone is not flagged.)
        expect(code, file).not.toMatch(/https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0):\d+/);
        expect(code, file).not.toMatch(/https?:\/\/[^\s"'`]*\/api\//);
      }
    });

    it('CSS loads nothing from other origins', () => {
      for (const file of files.filter((f) => f.endsWith('.css'))) {
        const css = readFileSync(join(outDir, file), 'utf8');
        expect(css, file).not.toMatch(/url\(\s*['"]?(https?:)?\/\//i);
        expect(css, file).not.toMatch(/@import/i);
      }
    });
  });

  describe('served by Express', () => {
    it('serves index.html with the CSP at the frontend routes', async () => {
      for (const path of ['/', '/products/1', '/orders/1/confirmation']) {
        const res = await request(t.app).get(path).set('Accept', 'text/html');
        expect(res.status).toBe(200);
        expect(res.text).toBe(indexHtml);
        expect(res.headers['cache-control']).toBe('no-store');
        expect(res.headers['content-security-policy']).toContain("default-src 'self'");
      }
    });

    it('serves every script and stylesheet with the MIME type nosniff requires, cached immutably', async () => {
      const refs = startTags(indexHtml).flatMap(({ name, attrs }) => {
        if (name === 'script') {
          const src = attr(attrs, 'src');
          return src === undefined ? [] : [{ url: src, type: /^(text|application)\/javascript/ }];
        }
        if (name === 'link' && /\brel\s*=\s*"(stylesheet|modulepreload)"/i.test(attrs)) {
          const href = attr(attrs, 'href');
          const isCss = /stylesheet/i.test(attrs);
          return href === undefined ? [] : [{ url: href, type: isCss ? /^text\/css/ : /^(text|application)\/javascript/ }];
        }
        return [];
      });
      expect(refs.length).toBeGreaterThan(0);

      for (const { url, type } of refs) {
        // Browsers send */* (scripts) or text/css (styles), never text/html.
        const res = await request(t.app).get(url).set('Accept', '*/*');
        expect(res.status, url).toBe(200);
        expect(res.headers['content-type'], url).toMatch(type);
        expect(res.headers['cache-control'], url).toBe('public, max-age=31536000, immutable');
        expect(res.headers['x-content-type-options']).toBe('nosniff');
      }
    });

    it('serves no .map file even if one is requested', async () => {
      const script = files.find((f) => f.endsWith('.js'));
      const res = await request(t.app).get(`/${String(script)}.map`).set('Accept', '*/*');
      expect(res.status).toBe(404);
    });
  });
});
