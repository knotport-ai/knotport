import { KP_UI_LIMITS } from '../kp-ui-limits'
import {
  isKpUiBinaryOperator,
  isKpUiSafeKey,
  isKpUiUnaryOperator,
  KP_UI_BINARY_PRECEDENCE,
  type KpUiExpression
} from './kp-ui-expression'
import { tokenizeKpUiExpression, type KpUiExpressionToken } from './kp-ui-expression-tokens'

const LOWEST_PRECEDENCE = 2

/** Written out of habit as `list.map(…)`, these mean the closed function: `map(list, …)`. */
const METHODS: ReadonlyMap<string, string> = new Map([
  ...[
    'map',
    'filter',
    'find',
    'findIndex',
    'some',
    'every',
    'join',
    'flatMap',
    'slice',
    'reverse'
  ].map((name): [string, string] => [name, name]),
  ['includes', 'has'],
  ['toFixed', 'fixed'],
  ['toLocaleString', 'num']
])

/** Thrown inside the parser only; `parseKpUiExpression` turns it into null. */
class KpUiExpressionSyntaxError extends Error {}

class ExpressionParser {
  private at = 0
  private nodes = 0

  constructor(private readonly tokens: readonly KpUiExpressionToken[]) {}

  parse(): KpUiExpression {
    const expression = this.ternary(0)
    if (this.at !== this.tokens.length) {
      this.fail()
    }
    return expression
  }

  private fail(): never {
    throw new KpUiExpressionSyntaxError('Not a kp-ui expression')
  }

  private node(expression: KpUiExpression): KpUiExpression {
    this.nodes += 1
    return this.nodes > KP_UI_LIMITS.expressionNodes ? this.fail() : expression
  }

  private mark(): string | null {
    const token = this.tokens[this.at]
    return token?.kind === 'mark' ? token.value : null
  }

  private take(mark: string): boolean {
    if (this.mark() !== mark) {
      return false
    }
    this.at += 1
    return true
  }

  private expect(mark: string): void {
    if (!this.take(mark)) {
      this.fail()
    }
  }

  private ternary(depth: number): KpUiExpression {
    if (depth > KP_UI_LIMITS.expressionDepth) {
      this.fail()
    }
    const parameters = this.parameters()
    if (parameters) {
      return this.node(['fn', parameters, this.ternary(depth + 1)])
    }
    const condition = this.binary(LOWEST_PRECEDENCE, depth)
    if (!this.take('?')) {
      return condition
    }
    const whenTrue = this.ternary(depth + 1)
    this.expect(':')
    return this.node(['cond', condition, whenTrue, this.ternary(depth + 1)])
  }

  /** The names before a `=>`, taken along with it; null, and nothing taken, when none is next. */
  private parameters(): string[] | null {
    const names: string[] = []
    let at = this.at
    const bracketed = this.isMark(at, '(')
    at += bracketed ? 1 : 0
    for (let token = this.tokens[at]; token?.kind === 'name'; token = this.tokens[at]) {
      names.push(token.value)
      at += 1
      if (names.length > KP_UI_LIMITS.formulaParameters) {
        return null
      }
      if (!bracketed || !this.isMark(at, ',')) {
        break
      }
      at += 1
    }
    if (bracketed && !this.isMark(at++, ')')) {
      return null
    }
    if ((names.length === 0 && !bracketed) || !this.isMark(at, '=>')) {
      return null
    }
    this.at = at + 1
    return names
  }

  private isMark(at: number, mark: string): boolean {
    const token = this.tokens[at]
    return token?.kind === 'mark' && token.value === mark
  }

  private binary(lowest: number, depth: number): KpUiExpression {
    if (depth > KP_UI_LIMITS.expressionDepth) {
      this.fail()
    }
    let left = this.unary(depth)
    for (;;) {
      const operator = this.mark()
      if (operator === null || !isKpUiBinaryOperator(operator)) {
        return left
      }
      const precedence = KP_UI_BINARY_PRECEDENCE[operator]
      if (precedence < lowest) {
        return left
      }
      this.at += 1
      const right = this.binary(operator === '**' ? precedence : precedence + 1, depth + 1)
      left = this.node(['bin', operator, left, right])
    }
  }

  private unary(depth: number): KpUiExpression {
    if (depth > KP_UI_LIMITS.expressionDepth) {
      this.fail()
    }
    const operator = this.mark()
    if (operator === null || !isKpUiUnaryOperator(operator)) {
      return this.postfix(depth)
    }
    this.at += 1
    return this.node(['un', operator, this.unary(depth + 1)])
  }

  private postfix(depth: number): KpUiExpression {
    let expression = this.primary(depth)
    for (;;) {
      if (this.take('.')) {
        const key = this.tokens[this.at++]
        if (key?.kind !== 'name' || !isKpUiSafeKey(key.value)) {
          return this.fail()
        }
        const method = this.mark() === '(' ? METHODS.get(key.value) : undefined
        if (expression[0] === 'id' && expression[1] === 'Math') {
          expression = this.node(['id', key.value])
        } else if (method) {
          this.at += 1
          expression = this.node(['call', method, [expression, ...this.list(')', depth)]])
        } else {
          expression = this.node(['mem', expression, key.value])
        }
      } else if (this.take('[')) {
        const key = this.ternary(depth + 1)
        this.expect(']')
        expression = this.node(['idx', expression, key])
      } else if (this.mark() === '(') {
        // Only a name can be called, and the evaluator knows a closed set of names.
        if (expression[0] !== 'id') {
          return this.fail()
        }
        this.at += 1
        expression = this.node(['call', expression[1], this.list(')', depth)])
      } else {
        return expression
      }
    }
  }

  /** Comma-separated expressions up to `end`, a trailing comma allowed. */
  private list(end: string, depth: number): KpUiExpression[] {
    const items: KpUiExpression[] = []
    while (!this.take(end)) {
      items.push(this.ternary(depth + 1))
      if (!this.take(',') && this.mark() !== end) {
        this.fail()
      }
    }
    return items
  }

  private primary(depth: number): KpUiExpression {
    const token = this.tokens[this.at++]
    if (token?.kind === 'number' || token?.kind === 'string') {
      return this.node(['lit', token.value])
    }
    if (token?.kind === 'name') {
      return this.node(namedExpression(token.value))
    }
    if (token?.kind !== 'mark') {
      return this.fail()
    }
    if (token.value === '(') {
      const inner = this.ternary(depth + 1)
      this.expect(')')
      return inner
    }
    if (token.value === '[') {
      return this.node(['arr', this.list(']', depth)])
    }
    return token.value === '{' ? this.record(depth) : this.fail()
  }

  private record(depth: number): KpUiExpression {
    const pairs: [string, KpUiExpression][] = []
    while (!this.take('}')) {
      const key = this.tokens[this.at++]
      if ((key?.kind !== 'name' && key?.kind !== 'string') || !isKpUiSafeKey(key.value)) {
        return this.fail()
      }
      if (this.take(':')) {
        pairs.push([key.value, this.ternary(depth + 1)])
      } else if (key.kind === 'name') {
        pairs.push([key.value, this.node(['id', key.value])])
      } else {
        return this.fail()
      }
      if (!this.take(',') && this.mark() !== '}') {
        this.fail()
      }
    }
    return this.node(['obj', pairs])
  }
}

function namedExpression(name: string): KpUiExpression {
  switch (name) {
    case 'true':
      return ['lit', true]
    case 'false':
      return ['lit', false]
    case 'null':
    case 'undefined':
      return ['lit', null]
    default:
      return ['id', name]
  }
}

/** Source to expression tree, or null when it is malformed or over a limit. */
export function parseKpUiExpression(source: string): KpUiExpression | null {
  if (source.length > KP_UI_LIMITS.expressionChars) {
    return null
  }
  const tokens = tokenizeKpUiExpression(source)
  if (!tokens || tokens.length === 0) {
    return null
  }
  try {
    return new ExpressionParser(tokens).parse()
  } catch (error) {
    if (error instanceof KpUiExpressionSyntaxError) {
      return null
    }
    throw error
  }
}
