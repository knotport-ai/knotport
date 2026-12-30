// Reads what an attribute can be from its source. A class that only some branches of a condition add is
// not one the element can be relied on to have.
import ts from 'typescript-api'

/** The expression itself, without the braces, parentheses or types around it. */
export function unwrap(node) {
  return node.expression &&
    (ts.isParenthesizedExpression(node) ||
      ts.isJsxExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node) ||
      ts.isNonNullExpression(node))
    ? unwrap(node.expression)
    : node
}

function isOperator(node, ...kinds) {
  return ts.isBinaryExpression(node) && kinds.includes(node.operatorToken.kind)
}

/** What the same file sets a constant to, such as `const row = 'w-full'` above the markup that uses it. */
function constantValue(name) {
  const isNamed = (declared) => declared.name.getText() === name.text
  for (let scope = name.parent; scope; scope = scope.parent) {
    if (
      ts.isFunctionLike(scope) &&
      scope.parameters.some((part) => mentions(part.name, name.text))
    ) {
      return undefined
    }
    for (const statement of scope.statements ?? []) {
      const list = ts.isVariableStatement(statement) ? statement.declarationList : null
      const declared = list?.declarations.find(isNamed)
      if (declared) {
        return list.flags & ts.NodeFlags.Const ? declared.initializer : undefined
      }
    }
  }
  return undefined
}

/** Whether a parameter, plain or destructured, takes that name. */
function mentions(node, name) {
  return (
    (ts.isIdentifier(node) && node.text === name) ||
    Boolean(ts.forEachChild(node, (child) => mentions(child, name) || undefined))
  )
}

/** What a class list, a `cn(...)` call or a condition says in every state, as `test` sees it. */
export function holdsInEveryBranch(value, test) {
  const node = unwrap(value)
  const holds = (part) => holdsInEveryBranch(part, test)
  if (ts.isStringLiteralLike(node)) {
    return test(node.text)
  }
  if (ts.isIdentifier(node)) {
    const constant = constantValue(node)
    return Boolean(constant && holds(constant))
  }
  if (ts.isTemplateExpression(node)) {
    // `h-${rows}` still reads as a height.
    const fixed = [node.head, ...node.templateSpans.map((span) => span.literal)]
    return (
      test(fixed.map((part) => part.text).join('${}')) ||
      node.templateSpans.some((span) => holds(span.expression))
    )
  }
  if (ts.isConditionalExpression(node)) {
    return holds(node.whenTrue) && holds(node.whenFalse)
  }
  if (isOperator(node, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken)) {
    return holds(node.left) && holds(node.right)
  }
  if (isOperator(node, ts.SyntaxKind.PlusToken)) {
    return holds(node.left) || holds(node.right)
  }
  if (ts.isArrayLiteralExpression(node)) {
    return node.elements.some(holds)
  }
  if (ts.isCallExpression(node)) {
    // `[...].filter(Boolean).join(' ')` as well as `cn(...)`.
    const joined = ts.isPropertyAccessExpression(node.expression) && node.expression.expression
    return node.arguments.some(holds) || Boolean(joined && holds(joined))
  }
  return false
}

/** Every value a condition can choose, such as both roles of `failed ? 'alert' : 'status'`. */
export function possibleValues(value) {
  const node = unwrap(value)
  if (ts.isConditionalExpression(node)) {
    return [node.whenTrue, node.whenFalse].flatMap(possibleValues)
  }
  return isOperator(
    node,
    ts.SyntaxKind.AmpersandAmpersandToken,
    ts.SyntaxKind.BarBarToken,
    ts.SyntaxKind.QuestionQuestionToken
  )
    ? [node.left, node.right].flatMap(possibleValues)
    : [node]
}
