// What a hand-written read state looks like in source: a screen that works out for itself whether an
// answer is loading, failed, old or empty. Shapes of code only, never the name of a screen or a file.
import ts from 'typescript-api'
import {
  each,
  enclosingFunction,
  findRequests,
  isAssignment,
  isVariable,
  some,
  unwrap
} from './component-requests.mjs'

// These give back an error's own words.
const RAW_TEXT_FUNCTION =
  /^(?:errorMessage|messageOf|botErrorMessage|botToolErrorMessage|extractIpcErrorMessage|String)$/
const TEXT_METHOD = /^(?:trim|slice|split|replace|replaceAll)$/
const TRANSLATES = /^(?:t|translate)$/
const LOOSE_FIELDS = new Set(['data', 'loaded', 'loading', 'error'])
const DISCRIMINANT = /^(?:status|state|kind)$/
// Only the shared reads may import it (check-read-state-imports.mjs), so a file that does is one.
const SHARED_READ_MODULE = /\/make-read-state$/

function isEquality(node) {
  return (
    ts.isBinaryExpression(node) &&
    (node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
      node.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken)
  )
}

/** `const turn = ++latest.current`, or the same with `+ 1`. */
function requestNumber(node) {
  if (!ts.isVariableDeclaration(node) || !ts.isIdentifier(node.name) || !node.initializer) {
    return null
  }
  const counted = /^(?:\+\+(\w+\.current)|(\w+\.current) \+=? 1)$/.exec(
    unwrap(node.initializer).getText()
  )
  return counted ? { name: node.name.text, counter: counted[1] ?? counted[2] } : null
}

function comparesNumber(scope, { name, counter }) {
  return some(scope, (node) => {
    const sides = isEquality(node) ? [node.left.getText(), node.right.getText()] : []
    return sides.includes(name) && sides.includes(counter)
  })
}

/** Requests whose loading, failure or newest answer the component keeps track of itself. */
function ownReadStates(tree, requests) {
  const found = requests
    .filter(
      ({ isRead, component, failure }) =>
        isRead && failure.some((part) => component.keepsState(part))
    )
    .map(({ node }) => node)
  each(tree, (node) => {
    const number = requestNumber(node)
    const scope = number && enclosingFunction(node)
    if (!scope || !comparesNumber(scope, number)) {
      return
    }
    const isWithin = (part) => ts.findAncestor(part, (parent) => parent === scope) !== undefined
    const numbered = requests.filter((request) => isWithin(request.node))
    if (
      numbered.length > 0 &&
      numbered.every(({ mayRead }) => mayRead) &&
      numbered[0].component.callsSetter(scope) &&
      !found.some(isWithin)
    ) {
      found.push(node)
    }
  })
  return found
}

/** What a failure is called where it is handled: `catch (error)` or `(error) => …`. */
function failureNames(failure) {
  const names = failure.map((part) =>
    ts.isCatchClause(part)
      ? part.variableDeclaration?.name.getText()
      : ts.isFunctionLike(part) && part.parameters[0]?.name.getText()
  )
  return new Set(names.filter(Boolean))
}

/** `errorMessage(error)`, `String(error)`, `error.message` or `${error}`. */
function isRawText(node, names) {
  const isFailure = (part) => part !== undefined && names.has(unwrap(part).getText())
  if (ts.isCallExpression(node)) {
    return RAW_TEXT_FUNCTION.test(node.expression.getText()) && isFailure(node.arguments[0])
  }
  if (ts.isPropertyAccessExpression(node)) {
    return node.name.text === 'message' && isFailure(node.expression)
  }
  return ts.isTemplateSpan(node) && isFailure(node.expression)
}

/** The block that declares `name`, seen from `node`. */
function declaringBlock(node, name) {
  return ts.findAncestor(node, (block) =>
    block.statements?.some(
      (statement) =>
        ts.isVariableStatement(statement) &&
        statement.declarationList.declarations.some((declared) => declared.name.getText() === name)
    )
  )
}

/** Where the text in the variable `name` ends up. */
function carriedTo(name, node, component, seen) {
  const block = declaringBlock(node, name)
  let found = null
  if (block && !seen.has(name)) {
    some(block, (use) => {
      const isUse = isVariable(use) && use.text === name && !ts.isVariableDeclaration(use.parent)
      found = isUse ? destination(use, component, new Set([...seen, name])) : null
      return found !== null
    })
  }
  return found
}

/**
 * The code that puts a text on screen or keeps it for that: a toast, a setter, a field of what is
 * written beside the answer, a `title` or the text of an element. Null when the text only decides
 * something, is logged or is handed to another function.
 */
function destination(node, component, seen = new Set()) {
  let isField = false
  for (let child = node, { parent } = node; parent; child = parent, { parent } = parent) {
    if (ts.isPropertyAssignment(parent) || ts.isShorthandPropertyAssignment(parent)) {
      isField = true
    } else if (ts.isVariableDeclaration(parent)) {
      return carriedTo(parent.name.getText(), parent, component, seen)
    } else if (isAssignment(parent)) {
      return isField || !ts.isIdentifier(parent.left)
        ? parent
        : carriedTo(parent.left.text, parent, component, seen)
    } else if (ts.isFunctionLike(parent)) {
      const call = parent.parent
      return ts.isCallExpression(call) && component.setsState(call.expression) ? call : null
    } else if (ts.isJsxExpression(parent)) {
      const holder = parent.parent
      return !ts.isJsxAttribute(holder) || holder.name.getText() === 'title' ? parent : null
    } else if (ts.isPropertyAccessExpression(parent)) {
      if (!TEXT_METHOD.test(parent.name.text)) {
        return null
      }
    } else if (ts.isCallExpression(parent) && child !== parent.expression) {
      const name = parent.expression.getText()
      if (/^toast\b/.test(name) || component.setsState(parent.expression)) {
        return parent
      }
      if (!TRANSLATES.test(name)) {
        return isField && !/^console\b/.test(name) ? parent : null
      }
      isField = false
    } else if (
      isEquality(parent) ||
      ts.isNewExpression(parent) ||
      (ts.isConditionalExpression(parent) && parent.condition === child) ||
      (ts.isStatement(parent) && !ts.isReturnStatement(parent) && !ts.isBlock(parent))
    ) {
      return null
    }
  }
  return null
}

/** Places where a failed read's own error text is shown, or kept to be shown. */
function rawFailureTexts(requests) {
  const found = new Set()
  const collect = (code, names, component) =>
    each(code, (node) => {
      const target = isRawText(node, names) ? destination(node, component) : null
      if (target) {
        found.add(target)
      }
    })
  for (const { isRead, component, failure } of requests) {
    if (!isRead) {
      continue
    }
    const names = failureNames(failure)
    const kept = new Set()
    for (const part of failure) {
      collect(part, names, component)
      // `setLoadError(error)` keeps the error itself, and the markup may read its text.
      each(part, (node) => {
        if (
          ts.isCallExpression(node) &&
          node.arguments.some((value) => names.has(value.getText())) &&
          component.setters.get(node.expression.getText())
        ) {
          kept.add(component.setters.get(node.expression.getText()))
        }
      })
    }
    if (kept.size > 0) {
      collect(component.root, kept, component)
    }
  }
  return [...found]
}

/** What the file calls `name` after importing it. */
function importedAs(tree, name) {
  for (const statement of tree.statements) {
    const bindings = ts.isImportDeclaration(statement) && statement.importClause?.namedBindings
    const found =
      bindings &&
      ts.isNamedImports(bindings) &&
      bindings.elements.find((element) => (element.propertyName ?? element.name).text === name)
    if (found) {
      return found.name.text
    }
  }
  return null
}

/** `loaded`, `data`, `loading` and `error` taken from useCachedAsync, each once per read. */
function looseFields(tree) {
  const hook = importedAs(tree, 'useCachedAsync')
  const found = []
  const take = (pattern) =>
    found.push(
      ...pattern.elements.filter((element) =>
        LOOSE_FIELDS.has((element.propertyName ?? element.name).getText())
      )
    )
  each(tree, (node) => {
    const value = ts.isVariableDeclaration(node) && node.initializer && unwrap(node.initializer)
    if (!hook || !value || !ts.isCallExpression(value) || value.expression.getText() !== hook) {
      return
    }
    if (ts.isObjectBindingPattern(node.name)) {
      take(node.name)
      return
    }
    const fields = new Map()
    const name = node.name.getText()
    each(enclosingFunction(node) ?? tree, (use) => {
      if (!isVariable(use) || use.text !== name) {
        return
      }
      const { parent } = use
      if (ts.isPropertyAccessExpression(parent) && LOOSE_FIELDS.has(parent.name.text)) {
        fields.set(parent.name.text, parent)
      } else if (ts.isVariableDeclaration(parent) && ts.isObjectBindingPattern(parent.name)) {
        take(parent.name)
      }
    })
    found.push(...fields.values())
  })
  return found
}

/** `[]`, `{}`, `0`, `''`, `false` and the like, or a constant of the file that is one of them. */
function isMadeUp(node, tree) {
  const value = unwrap(node)
  if (ts.isIdentifier(value)) {
    const declared = tree.statements
      .filter(ts.isVariableStatement)
      .flatMap((statement) => statement.declarationList.declarations)
      .find((declaration) => declaration.name.getText() === value.text)
    return Boolean(declared?.initializer) && isMadeUp(declared.initializer, tree)
  }
  return (
    ts.isArrayLiteralExpression(value) ||
    ts.isObjectLiteralExpression(value) ||
    ts.isNumericLiteral(value) ||
    ts.isStringLiteralLike(value) ||
    value.kind === ts.SyntaxKind.TrueKeyword ||
    value.kind === ts.SyntaxKind.FalseKeyword ||
    (ts.isNewExpression(value) && /^(?:Map|Set)$/.test(value.expression.getText()))
  )
}

/** The `x` of `x.status === 'ready'`, which `&&` may join to other conditions. */
function readyAnswer(condition) {
  const test = unwrap(condition)
  if (!isEquality(test)) {
    return ts.isBinaryExpression(test) &&
      test.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
      ? (readyAnswer(test.left) ?? readyAnswer(test.right))
      : null
  }
  const { left, right } = test
  return ts.isPropertyAccessExpression(left) &&
    DISCRIMINANT.test(left.name.text) &&
    ts.isStringLiteralLike(right) &&
    right.text === 'ready'
    ? { name: left.expression.getText(), field: left.name.text, test }
    : null
}

/** `read.status === 'ready' ? read.value : []`: an unknown answer that looks like an empty one. */
function madeUpDefaults(tree) {
  const found = []
  each(tree, (node) => {
    const ready = ts.isConditionalExpression(node) ? readyAnswer(node.condition) : null
    if (!ready) {
      return
    }
    const isNegated = ready.test.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken
    const [known, unknown] = isNegated
      ? [node.whenFalse, node.whenTrue]
      : [node.whenTrue, node.whenFalse]
    const takesValue = some(
      known,
      (part) =>
        ts.isPropertyAccessExpression(part) &&
        part.expression.getText() === ready.name &&
        part.name.text !== ready.field
    )
    if (takesValue && isMadeUp(unknown, tree)) {
      found.push(node)
    }
  })
  return found
}

function isOpeningTag(node) {
  return ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)
}

/** Live regions written by hand in a file that draws a ReadArea, which announces by itself. */
function ownLiveRegions(tree) {
  const isReadArea = (node) => isOpeningTag(node) && node.tagName.getText() === 'ReadArea'
  const found = []
  if (!some(tree, isReadArea)) {
    return found
  }
  each(tree, (node) => {
    const announces =
      isOpeningTag(node) &&
      !isReadArea(node) &&
      node.attributes.properties.some((attribute) => {
        const name = ts.isJsxAttribute(attribute) ? attribute.name.getText() : ''
        const value = name ? (attribute.initializer?.getText() ?? '') : ''
        return name === 'aria-live'
          ? !/^\W*off\W*$/.test(value)
          : name === 'role' && /\bstatus\b/.test(value)
      })
    if (announces) {
      found.push(node)
    }
  })
  return found
}

/** Cheap text test: most files hold none of the patterns and are not parsed. */
const CANDIDATE = /\bawait\b|\.then\(|\.catch\(|\.finally\(|useCachedAsync|'ready'|<ReadArea\b/

/** Every hand-written read state in the file, as `{ pattern, line }`. */
export function findHandWrittenReads(file, source) {
  if (!CANDIDATE.test(source)) {
    return []
  }
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind)
  const isSharedRead = tree.statements.some(
    (statement) =>
      ts.isImportDeclaration(statement) && SHARED_READ_MODULE.test(statement.moduleSpecifier.text)
  )
  if (isSharedRead) {
    return []
  }
  const requests = findRequests(tree)
  const nodes = {
    'own loading or failed state': ownReadStates(tree, requests),
    'raw error text': rawFailureTexts(requests),
    'loose useCachedAsync field': looseFields(tree),
    'made-up value for an unknown answer': madeUpDefaults(tree),
    'live region beside ReadArea': ownLiveRegions(tree)
  }
  return Object.entries(nodes)
    .flatMap(([pattern, found]) =>
      found.map((node) => ({
        pattern,
        line: tree.getLineAndCharacterOfPosition(node.getStart()).line + 1
      }))
    )
    .sort((a, b) => a.line - b.line)
}
