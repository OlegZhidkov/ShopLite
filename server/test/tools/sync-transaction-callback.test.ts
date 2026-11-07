import { fileURLToPath } from 'node:url';
import { RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import { describe, it } from 'vitest';
import rule from '../../tools/eslint/sync-transaction-callback.ts';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const fixturesDir = fileURLToPath(new URL('./fixtures/', import.meta.url));

const ruleTester = new RuleTester({
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: {
      projectService: true,
      tsconfigRootDir: fixturesDir,
    },
  },
});

/** Shared declarations so the type checker knows which calls return Promises. */
const PRELUDE = `
declare const db: unknown;
declare function runInTransaction<T>(db: unknown, fn: () => T): T;
declare function syncWork(): number;
declare function asyncWork(): Promise<number>;
declare function maybeAsync(): number | Promise<number>;
declare const repo: { save(): void; load(): Promise<void> };
`;

const filename = `${fixturesDir}file.ts`;
const code = (body: string): { code: string; filename: string } => ({ code: `${PRELUDE}\n${body}`, filename });

ruleTester.run('sync-transaction-callback', rule, {
  valid: [
    code('runInTransaction(db, () => syncWork());'),
    code('runInTransaction(db, () => { repo.save(); return syncWork(); });'),
    code('runInTransaction(db, function () { return syncWork(); });'),
    code('const xs = runInTransaction(db, () => [1, 2].map((x) => x + syncWork()));'),
    // Services may do async work OUTSIDE transactions.
    code('async function checkout() { runInTransaction(db, () => syncWork()); await asyncWork(); runInTransaction(db, () => syncWork()); }'),
    code('async function service() { await repo.load(); }'),
    code("import { runInTransaction } from './db';"),
  ],
  invalid: [
    { ...code('runInTransaction(db, async () => syncWork());'), errors: [{ messageId: 'asyncCallback' }] },
    { ...code('runInTransaction(db, async function () { return 1; });'), errors: [{ messageId: 'asyncCallback' }] },
    { ...code('runInTransaction(db, function* () { yield 1; });'), errors: [{ messageId: 'asyncCallback' }, { messageId: 'awaitInside' }] },
    { ...code('const fn = () => 1; runInTransaction(db, fn);'), errors: [{ messageId: 'inlineCallback' }] },
    { ...code('runInTransaction(db, () => { void asyncWork(); });'), errors: [{ messageId: 'promiseCall' }] },
    { ...code('runInTransaction(db, () => { asyncWork(); });'), errors: [{ messageId: 'promiseCall' }] },
    { ...code('runInTransaction(db, () => { const p = repo.load(); return p; });'), errors: [{ messageId: 'promiseCall' }] },
    { ...code('runInTransaction(db, () => { maybeAsync(); });'), errors: [{ messageId: 'promiseCall' }] },
    {
      ...code('runInTransaction(db, () => { const later = async () => { await asyncWork(); }; return 1; });'),
      errors: [{ messageId: 'nestedAsync' }, { messageId: 'awaitInside' }, { messageId: 'promiseCall' }],
    },
    { ...code('runInTransaction(db, () => { new Promise(() => undefined); });'), errors: [{ messageId: 'promiseApi' }] },
    {
      ...code('declare const p: PromiseLike<number>; runInTransaction(db, () => { p.then(() => 1); });'),
      errors: [{ messageId: 'promiseApi' }],
    },
    { ...code('runInTransaction(db, () => { setTimeout(() => undefined, 0); });'), errors: [{ messageId: 'scheduler' }] },
    { ...code('runInTransaction(db, () => { queueMicrotask(() => undefined); });'), errors: [{ messageId: 'scheduler' }] },
    { ...code('runInTransaction(db, () => { process.nextTick(() => undefined); });'), errors: [{ messageId: 'scheduler' }] },
    {
      ...code('runInTransaction(db, () => { runInTransaction(db, () => 1); });'),
      errors: [{ messageId: 'nestedTransaction' }],
    },
    {
      ...code("import { runInTransaction as tx } from './db';"),
      errors: [{ messageId: 'noAlias' }],
    },
  ],
});

// Known limitation (documented): async work hidden inside an external synchronous
// function cannot be detected. `syncWork` could internally schedule a timer; the rule
// only inspects the callback body. Covered instead by synchronous repositories, the
// runtime Promise check and code review.
ruleTester.run('sync-transaction-callback (known limitation)', rule, {
  valid: [code('runInTransaction(db, () => syncWork());')],
  invalid: [],
});
