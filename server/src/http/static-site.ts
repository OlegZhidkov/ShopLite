import { statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import express, { type Request, type Router } from 'express';

/**
 * Serving the production frontend build (Build Specification §8.4). Mounted
 * after the API and the API 404 handler, so `/api` paths never reach it.
 */

const INDEX_FILE = 'index.html';

/**
 * Vite's default asset names: `assets/<name>-<8-character hash>.<ext>`.
 * Implementation assumption (Build Specification §8.4): if the Vite
 * configuration or version changes the asset naming, change this pattern,
 * its tests and production-build.test.ts together.
 */
const HASHED_ASSET = /^assets\/(?:[^/]+\/)*[^/]+-[A-Za-z0-9_-]{8}\.[A-Za-z0-9]+$/;

export const CACHE_IMMUTABLE = 'public, max-age=31536000, immutable';

export class StaticDirError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StaticDirError';
  }
}

function isDirectory(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
}

function isFile(path: string): boolean {
  return statSync(path, { throwIfNoEntry: false })?.isFile() === true;
}

/** Startup check: the configured directory must exist and contain index.html. */
export function checkStaticDir(dir: string): void {
  if (!isDirectory(dir)) {
    throw new StaticDirError(`SHOPLITE_STATIC_DIR is not a directory: ${dir}`);
  }
  if (!isFile(join(dir, INDEX_FILE))) {
    throw new StaticDirError(`SHOPLITE_STATIC_DIR has no index.html: ${dir}`);
  }
}

/**
 * Cache-Control for a served file. The comparison ignores case because the
 * file system may (macOS) and URL paths may differ in case from the file.
 */
export function cacheControlFor(root: string, filePath: string): string {
  const rel = relative(root, filePath).split(sep).join('/').toLowerCase();
  if (rel === INDEX_FILE) {
    return 'no-store';
  }
  return HASHED_ASSET.test(rel) ? CACHE_IMMUTABLE : 'no-cache';
}

/**
 * True when the Accept header explicitly lists text/html with a non-zero
 * quality. Wildcards do not count: browsers request scripts and styles with
 * `*\/*`, and a missing asset must not receive index.html.
 */
export function acceptsHtml(accept: string | undefined): boolean {
  if (accept === undefined) {
    return false;
  }
  return accept.split(',').some((range) => {
    const [type = '', ...params] = range.split(';').map((part) => part.trim().toLowerCase());
    if (type !== 'text/html') {
      return false;
    }
    const q = params.find((param) => param.startsWith('q='));
    if (q === undefined) {
      return true;
    }
    const value = Number(q.slice(2));
    return Number.isFinite(value) && value > 0;
  });
}

function isReservedPath(path: string): boolean {
  const lower = path.toLowerCase();
  return lower === '/api' || lower.startsWith('/api/') || lower === '/assets' || lower.startsWith('/assets/');
}

function isFrontendNavigation(req: Request): boolean {
  return (req.method === 'GET' || req.method === 'HEAD') && !isReservedPath(req.path) && acceptsHtml(req.headers.accept);
}

export function staticSite(root: string): Router {
  const router = express.Router();

  router.use(
    express.static(root, {
      index: false,
      redirect: false,
      dotfiles: 'ignore',
      fallthrough: true,
      cacheControl: false,
      setHeaders: (res, filePath) => {
        res.setHeader('Cache-Control', cacheControlFor(root, filePath));
      },
    }),
  );

  router.use((req, res, next) => {
    if (!isFrontendNavigation(req)) {
      next();
      return;
    }
    // On failure the error handler answers (500, no-store); no file path reaches the client.
    const options = { root, cacheControl: false, dotfiles: 'deny', headers: { 'Cache-Control': 'no-store' } } as const;
    res.sendFile(INDEX_FILE, options, (err?: Error) => {
      if (err !== undefined) {
        next(err);
      }
    });
  });

  return router;
}
