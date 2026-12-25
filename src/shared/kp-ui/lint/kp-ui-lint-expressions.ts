// Every expression a compiled block holds, and what each one calls and reads.
import {
  isKpUiCellElement,
  isKpUiElement,
  kpUiChildren,
  type KpUiBlock,
  type KpUiCell,
  type KpUiElementNode,
  type KpUiProp
} from '../document/kp-ui-document'
import { isKpUiSafeKey, type KpUiExpression } from '../expression/kp-ui-expression'
import type { KpUiTextPart } from '../expression/kp-ui-text-parts'

export type KpUiExpressionUse = {
  /** Every function named, and those that take `x => …` but were given none. */
  readonly calls: Set<string>
  readonly callsWithoutLambda: Set<string>
  /** Names read that no `x => …` around them gives. */
  readonly names: Set<string>
  readonly lambdaNames: Set<string>
  readonly unsafeKeys: Set<string>
}

export function emptyKpUiExpressionUse(): KpUiExpressionUse {
  return {
    calls: new Set(),
    callsWithoutLambda: new Set(),
    names: new Set(),
    lambdaNames: new Set(),
    unsafeKeys: new Set()
  }
}

function walk(
  expression: KpUiExpression,
  use: KpUiExpressionUse,
  bound: ReadonlySet<string>,
  takesLambda: (name: string) => boolean
): void {
  const next = (inner: KpUiExpression, names = bound) => walk(inner, use, names, takesLambda)
  switch (expression[0]) {
    case 'lit':
      return
    case 'id':
      if (!bound.has(expression[1])) {
        use.names.add(expression[1])
      }
      return
    case 'arr':
      expression[1].forEach((item) => next(item))
      return
    case 'obj':
      for (const [key, value] of expression[1]) {
        if (!isKpUiSafeKey(key)) {
          use.unsafeKeys.add(key)
        }
        next(value)
      }
      return
    case 'un':
      next(expression[2])
      return
    case 'bin':
      next(expression[2])
      next(expression[3])
      return
    case 'cond':
      next(expression[1])
      next(expression[2])
      next(expression[3])
      return
    case 'mem':
      if (!isKpUiSafeKey(expression[2])) {
        use.unsafeKeys.add(expression[2])
      }
      next(expression[1])
      return
    case 'idx': {
      const index = expression[2]
      if (index[0] === 'lit' && typeof index[1] === 'string' && !isKpUiSafeKey(index[1])) {
        use.unsafeKeys.add(index[1])
      }
      next(expression[1])
      next(index)
      return
    }
    case 'call': {
      const [, name, args] = expression
      use.calls.add(name)
      if (takesLambda(name) && args[1]?.[0] !== 'fn') {
        use.callsWithoutLambda.add(name)
      }
      args.forEach((argument) => next(argument))
      return
    }
    case 'fn': {
      expression[1].forEach((name) => use.lambdaNames.add(name))
      next(expression[2], new Set([...bound, ...expression[1]]))
    }
  }
}

function propExpressions(props: Readonly<Record<string, KpUiProp>> | undefined): KpUiExpression[] {
  return Object.values(props ?? {}).flatMap((prop) =>
    typeof prop === 'object' && prop !== null ? [prop.$] : []
  )
}

function partExpressions(parts: readonly KpUiTextPart[] | undefined): KpUiExpression[] {
  return (parts ?? []).flatMap((part) => (typeof part === 'object' ? [part.$] : []))
}

function cellExpressions(cell: KpUiCell): KpUiExpression[] {
  if (typeof cell === 'string') {
    return []
  }
  return cell.flatMap((part) =>
    typeof part === 'string'
      ? []
      : isKpUiCellElement(part)
        ? [...propExpressions(part.p), ...partExpressions(part.s)]
        : [part.$]
  )
}

function nodeExpressions(node: KpUiElementNode, into: KpUiExpression[]): void {
  into.push(...propExpressions(node.p))
  if (node.g) {
    for (const cell of [...node.g.head, ...node.g.rows.flat()]) {
      into.push(...cellExpressions(cell))
    }
  }
  for (const child of kpUiChildren(node)) {
    if (isKpUiElement(child)) {
      nodeExpressions(child, into)
    } else {
      into.push(...partExpressions(child.s))
    }
  }
}

/** What every formula, prop, text and table cell of `block` calls and reads. */
export function readKpUiExpressionUse(
  block: KpUiBlock,
  takesLambda: (name: string) => boolean
): KpUiExpressionUse {
  const expressions: KpUiExpression[] = block.state.flatMap((cell) =>
    cell[1] === 'fx' ? [cell[2]] : []
  )
  nodeExpressions(block.root, expressions)
  const use = emptyKpUiExpressionUse()
  for (const expression of expressions) {
    walk(expression, use, new Set(), takesLambda)
  }
  return use
}
