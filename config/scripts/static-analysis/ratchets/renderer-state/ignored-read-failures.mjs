// Reads that a component keeps the answer of while doing nothing when they fail, so what it shows next
// looks like an answer.
import ts from 'typescript-api'
import { isChainCall, unwrap } from './component-requests.mjs'

// A host that can't say whether it can do something can't do it, so these may stay quiet.
const CAPABILITY = /^(?:can|has|is|probe|supports?)(?![a-z])|Supports?[A-Z]|Capabilit/

function isCapability(name) {
  return CAPABILITY.test(name.slice(name.lastIndexOf('.') + 1))
}

function isUnknown(value) {
  return (
    value.kind === ts.SyntaxKind.NullKeyword ||
    ts.isVoidExpression(value) ||
    (ts.isIdentifier(value) && value.text === 'undefined')
  )
}

/** `[]`, `{}`, `0`, `''`, `false` or `new Map()`: what an answer with nothing in it looks like. */
function isEmptyAnswer(value) {
  return (
    (ts.isArrayLiteralExpression(value) && value.elements.length === 0) ||
    (ts.isObjectLiteralExpression(value) && value.properties.length === 0) ||
    (ts.isNumericLiteral(value) && Number(value.text) === 0) ||
    (ts.isStringLiteralLike(value) && value.text === '') ||
    value.kind === ts.SyntaxKind.FalseKeyword ||
    (ts.isNewExpression(value) &&
      /^(?:Map|Set)$/.test(value.expression.getText()) &&
      !value.arguments?.length)
  )
}

function isLog(node) {
  return ts.isCallExpression(node) && node.expression.getText().startsWith('console.')
}

/** What a value tells the code it is given to: that there is none (`unknown`), that it is `empty`, or null. */
function resultOf(value) {
  if (!value || isUnknown(value)) {
    return 'unknown'
  }
  return isEmptyAnswer(value) ? 'empty' : null
}

/** What statements that only log or leave give back, as `resultOf` says it. Null when they do more. */
function quietBlock(statements) {
  const results = statements.map((statement) => {
    if (ts.isExpressionStatement(statement)) {
      return isLog(statement.expression) ? 'unknown' : null
    }
    if (ts.isReturnStatement(statement)) {
      return resultOf(statement.expression && unwrap(statement.expression))
    }
    if (ts.isIfStatement(statement)) {
      return statement.elseStatement ? null : quietBlock([statement.thenStatement])
    }
    return ts.isBlock(statement) ? quietBlock(statement.statements) : null
  })
  return results.includes(null) ? null : results.includes('empty') ? 'empty' : 'unknown'
}

/** The same for a failure handler: a `catch`, a function or `console.error` itself. */
function quietResult(handler) {
  if (ts.isCatchClause(handler)) {
    return quietBlock(handler.block.statements)
  }
  if (!ts.isFunctionLike(handler)) {
    return /^console\.\w+$/.test(handler.getText()) ? 'unknown' : null
  }
  if (ts.isBlock(handler.body)) {
    return quietBlock(handler.body.statements)
  }
  const value = unwrap(handler.body)
  return isLog(value) ? 'unknown' : resultOf(value)
}

/** The links of a chain in the order they run, as `{ next, handler }`. */
function linksOf(node) {
  const links = []
  for (let call = node; isChainCall(call); call = call.expression.expression) {
    const method = call.expression.name.text
    const [first, second] = call.arguments
    links.unshift({
      call,
      next: method === 'then' ? first : undefined,
      handler: method === 'then' ? second : method === 'catch' ? first : undefined
    })
  }
  return links
}

/** `window.api.books.list()` or a call by method name. Others may answer a failure instead of rejecting. */
function isBridgeCall(call, names) {
  return /^window\.api\b/.test(call.getText()) || names.some((name) => name.includes('.'))
}

/** A chain whose failure reaches nobody, or reaches the component as an empty answer. */
function isIgnoredInChain({ node, component, names }) {
  const links = linksOf(node)
  const kept = links.findIndex(({ next }) => next && component.keepsState(next))
  const handled = links.filter(({ handler }) => handler)
  if (handled.length === 0) {
    const isDropped = ts.isExpressionStatement(node.parent) || ts.isVoidExpression(node.parent)
    return kept !== -1 && isDropped && isBridgeCall(links[0].call, names)
  }
  const results = handled.map(({ handler }) => quietResult(handler))
  if (results.includes(null)) {
    return false
  }
  return handled.some(({ call }, index) => {
    const isLate = kept !== -1 && links.findIndex((link) => link.call === call) >= kept
    // Before the answer is kept, `null` still tells the code after it that there is none.
    return isLate || (results[index] === 'empty' && (kept !== -1 || component.keepsValue(node)))
  })
}

/** Whether `node` runs because something else already failed. */
function isInFailure(node, requests) {
  return requests.some(({ failure }) =>
    failure.some((part) => ts.findAncestor(node.parent, (parent) => parent === part))
  )
}

/** Reads whose answer the component keeps and whose failure it ignores. What is asked must have a name. */
export function ignoredReadFailures(requests) {
  return requests
    .filter((request) => {
      const { node, component, isRead, mayRead, names, asked, failure } = request
      if (!isRead || !mayRead || names.every(isCapability)) {
        return false
      }
      const isIgnored = ts.isTryStatement(node)
        ? failure.every((part) => ts.isCatchClause(part) && quietResult(part) !== null) &&
          asked.some((part) => component.keepsValue(part))
        : isIgnoredInChain(request)
      return isIgnored && !isInFailure(node, requests)
    })
    .map(({ node }) => node)
}
