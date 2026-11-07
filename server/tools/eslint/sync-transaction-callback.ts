import type { Rule } from 'eslint';
import type ts from 'typescript';

/**
 * shoplite/sync-transaction-callback
 *
 * Every callback passed to runInTransaction(db, fn) must be synchronous
 * (Build Specification §7). The TypeScript signature of runInTransaction is the
 * primary safeguard; this rule additionally rejects async work hidden inside
 * the callback body:
 *
 * - the callback must be an inline arrow/function expression (so it can be analyzed)
 * - it must not be async or a generator
 * - no await / yield, and no nested async functions
 * - no call whose return type is Promise-like (requires type information)
 * - no new Promise, .then/.catch/.finally, timers or microtask scheduling
 * - no nested runInTransaction
 * - runInTransaction must not be renamed on import
 *
 * Known limitation: async work hidden inside an external synchronous function
 * called from the callback (for example a helper defined elsewhere that
 * schedules a timer) cannot be detected. Synchronous repositories, the runtime
 * Promise check and code review cover that case.
 */

const HELPER = 'runInTransaction';
const SCHEDULERS = new Set(['setTimeout', 'setInterval', 'setImmediate', 'queueMicrotask', 'nextTick']);
const PROMISE_METHODS = new Set(['then', 'catch', 'finally']);

type Node = Rule.Node;
type CallNode = Node & { type: 'CallExpression' };
type FunctionNode = Node & { type: 'ArrowFunctionExpression' | 'FunctionExpression' };

interface ParserServices {
  readonly program?: ts.Program | null;
  readonly esTreeNodeToTSNodeMap?: { get(node: unknown): ts.Node | undefined };
}

function isFunctionNode(node: Node | undefined): node is FunctionNode {
  return node?.type === 'ArrowFunctionExpression' || node?.type === 'FunctionExpression';
}

function calleeName(node: CallNode): string | undefined {
  const callee = node.callee;
  if (callee.type === 'Identifier') {
    return callee.name;
  }
  if (callee.type === 'MemberExpression' && !callee.computed && callee.property.type === 'Identifier') {
    return callee.property.name;
  }
  return undefined;
}

function isHelperCall(node: Node): boolean {
  return node.type === 'CallExpression' && calleeName(node) === HELPER;
}

/** The transaction callback that contains `node`, if any. */
function enclosingTransactionCallback(node: Node): FunctionNode | undefined {
  let child: Node = node;
  let parent: Node | null = node.parent;
  while (parent !== null) {
    if (parent.type === 'CallExpression' && isHelperCall(parent) && parent.arguments[1] === child && isFunctionNode(child)) {
      return child;
    }
    child = parent;
    parent = parent.parent;
  }
  return undefined;
}

function isThenable(checker: ts.TypeChecker, type: ts.Type): boolean {
  if (type.isUnion()) {
    return type.types.some((member) => isThenable(checker, member));
  }
  const then = type.getProperty('then');
  if (then === undefined) {
    return false;
  }
  const declaration = then.valueDeclaration ?? then.declarations?.[0];
  if (declaration === undefined) {
    return false;
  }
  return checker.getTypeOfSymbolAtLocation(then, declaration).getCallSignatures().length > 0;
}

const rule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: { description: 'Require runInTransaction callbacks to be synchronous.' },
    schema: [],
    messages: {
      inlineCallback: 'Pass an inline arrow or function expression to runInTransaction so it can be checked.',
      asyncCallback: 'runInTransaction callbacks must not be async or generator functions.',
      awaitInside: 'await/yield is not allowed inside a runInTransaction callback.',
      nestedAsync: 'Async functions are not allowed inside a runInTransaction callback.',
      promiseCall: 'This call returns a Promise; asynchronous work is not allowed inside a runInTransaction callback.',
      promiseApi: 'Promises are not allowed inside a runInTransaction callback.',
      scheduler: 'Timers and microtask scheduling are not allowed inside a runInTransaction callback.',
      nestedTransaction: 'Nested runInTransaction calls are not allowed.',
      noAlias: 'Do not rename runInTransaction on import; the sync-transaction-callback rule relies on its name.',
    },
  },

  create(context) {
    const services = context.sourceCode.parserServices as ParserServices | undefined;
    const program = services?.program ?? undefined;
    const nodeMap = services?.esTreeNodeToTSNodeMap;
    const checker = program?.getTypeChecker();

    const insideCallback = (node: Node): boolean => enclosingTransactionCallback(node) !== undefined;

    return {
      ImportSpecifier(node) {
        const imported = node.imported.type === 'Identifier' ? node.imported.name : String(node.imported.value);
        if (imported === HELPER && node.local.name !== HELPER) {
          context.report({ node, messageId: 'noAlias' });
        }
      },

      CallExpression(node) {
        if (isHelperCall(node)) {
          if (insideCallback(node)) {
            context.report({ node, messageId: 'nestedTransaction' });
          }
          const callback = node.arguments[1];
          if (callback === undefined) {
            return;
          }
          if (callback.type !== 'ArrowFunctionExpression' && callback.type !== 'FunctionExpression') {
            context.report({ node: callback, messageId: 'inlineCallback' });
            return;
          }
          if (callback.async || callback.generator) {
            context.report({ node: callback, messageId: 'asyncCallback' });
          }
          return;
        }

        if (!insideCallback(node)) {
          return;
        }

        const name = calleeName(node);
        if (name !== undefined && SCHEDULERS.has(name)) {
          context.report({ node, messageId: 'scheduler' });
          return;
        }
        if (name !== undefined && PROMISE_METHODS.has(name) && node.callee.type === 'MemberExpression') {
          context.report({ node, messageId: 'promiseApi' });
          return;
        }
        if (checker !== undefined && nodeMap !== undefined) {
          const tsNode = nodeMap.get(node);
          if (tsNode !== undefined && isThenable(checker, checker.getTypeAtLocation(tsNode))) {
            context.report({ node, messageId: 'promiseCall' });
          }
        }
      },

      NewExpression(node) {
        if (node.callee.type === 'Identifier' && node.callee.name === 'Promise' && insideCallback(node)) {
          context.report({ node, messageId: 'promiseApi' });
        }
      },

      AwaitExpression(node) {
        if (insideCallback(node)) {
          context.report({ node, messageId: 'awaitInside' });
        }
      },

      YieldExpression(node) {
        if (insideCallback(node)) {
          context.report({ node, messageId: 'awaitInside' });
        }
      },

      ':function'(node: Node) {
        const isAsync = 'async' in node && node.async;
        if (isAsync && insideCallback(node) && enclosingTransactionCallback(node) !== node) {
          context.report({ node, messageId: 'nestedAsync' });
        }
      },
    };
  },
};

export default rule;
