// A total interpreter over the expression tree. There is no code generation and no host object in
// reach: an expression sees its state cells, the literals it wrote and a closed set of functions.
import { KP_UI_LIMITS } from '../kp-ui-limits'
import {
  isKpUiList,
  isKpUiRecord,
  isKpUiSafeKey,
  type KpUiBinaryOperator,
  type KpUiExpression,
  type KpUiValue
} from './kp-ui-expression'
import { isKpUiNumber, KP_UI_FUNCTIONS, readKpUiKey } from './kp-ui-expression-functions'
import { isKpUiListFunction, runKpUiListFunction } from './kp-ui-list-functions'
import { extendKpUiScope, type KpUiFormula, type KpUiScope } from './kp-ui-scope'

/** Names that always mean the same, unless a cell takes them. */
export const KP_UI_CONSTANTS: ReadonlyMap<string, number> = new Map([
  ['PI', Math.PI],
  ['E', Math.E]
])

/** Applying a formula takes several calls of the host's own stack, so it counts for more. */
const APPLY_DEPTH = 8

class Evaluation {
  private readonly allowed: number
  private steps: number

  constructor(private scope: KpUiScope) {
    this.allowed = Math.min(KP_UI_LIMITS.evaluationSteps, scope.budget?.steps ?? Infinity)
    this.steps = this.allowed
  }

  get used(): number {
    return this.allowed - Math.max(0, this.steps)
  }

  run(expression: KpUiExpression, depth = 0): KpUiValue {
    this.steps -= 1
    // A tree from another device has not been through this parser, so depth is bounded here as well.
    if (this.steps < 0 || depth > KP_UI_LIMITS.evaluationDepth) {
      return null
    }
    const next = depth + 1
    switch (expression[0]) {
      case 'lit':
        return expression[1]
      case 'id':
        return this.read(expression[1], next) ?? KP_UI_CONSTANTS.get(expression[1]) ?? null
      case 'arr':
        return expression[1].slice(0, KP_UI_LIMITS.arrayItems).map((item) => this.run(item, next))
      case 'obj':
        return this.record(expression[1], next)
      case 'un': {
        const value = this.run(expression[2], next)
        if (expression[1] === '!') {
          return !value
        }
        return isKpUiNumber(value) ? (expression[1] === '-' ? -value : value) : null
      }
      case 'mem': {
        const target = this.run(expression[1], next)
        if (typeof target === 'string' || isKpUiList(target)) {
          return expression[2] === 'length' ? target.length : null
        }
        return isKpUiRecord(target) ? readKpUiKey(target, expression[2]) : null
      }
      case 'idx': {
        const target = this.run(expression[1], next)
        const key = this.run(expression[2], next)
        if (isKpUiList(target)) {
          return isKpUiNumber(key) ? (target[key] ?? null) : null
        }
        return isKpUiRecord(target) && typeof key === 'string' ? readKpUiKey(target, key) : null
      }
      case 'cond':
        return this.run(this.run(expression[1], next) ? expression[2] : expression[3], next)
      case 'call':
        return this.call(expression[1], expression[2], next)
      case 'bin':
        return this.binary(expression[1], expression[2], expression[3], next)
      case 'fn':
        return null
    }
  }

  /** Another cell's formula starts as deep as this one is, so a chain of them has one limit. */
  private read(name: string, depth: number): KpUiValue {
    const { budget } = this.scope
    if (!budget) {
      return this.scope.get(name)
    }
    const outer = budget.depth
    budget.depth = depth
    const value = this.scope.get(name)
    budget.depth = outer
    return value
  }

  private record(pairs: readonly (readonly [string, KpUiExpression])[], depth: number): KpUiValue {
    return Object.fromEntries(
      pairs
        .filter(([key]) => isKpUiSafeKey(key))
        .map(([key, value]): [string, KpUiValue] => [key, this.run(value, depth)])
    )
  }

  private call(name: string, args: readonly KpUiExpression[], depth: number): KpUiValue {
    if (name === 'if') {
      const [condition, whenTrue, whenFalse] = args
      const branch = condition && this.run(condition, depth) ? whenTrue : whenFalse
      return branch ? this.run(branch, depth) : null
    }
    const [first, second] = args
    if (first && second?.[0] === 'fn' && isKpUiListFunction(name)) {
      const list = this.run(first, depth)
      return isKpUiList(list)
        ? runKpUiListFunction(name, list.slice(0, KP_UI_LIMITS.listFunctionItems), (...values) =>
            this.apply(second, values, this.scope, depth)
          )
        : null
    }
    const values = args
      .slice(0, KP_UI_LIMITS.arrayItems)
      .map((argument) => this.run(argument, depth))
    const formula = this.scope.formula?.(name)
    if (formula) {
      // It sees the cells, never the names of the list it is called from.
      return this.apply(formula, values, this.scope.cells ?? this.scope, depth)
    }
    const result = KP_UI_FUNCTIONS.get(name)?.(values) ?? null
    this.steps -= values.reduce((total: number, value) => total + size(value), size(result))
    return typeof result === 'number' && !Number.isFinite(result) ? null : result
  }

  private apply(
    [, parameters, body]: KpUiFormula,
    values: readonly KpUiValue[],
    scope: KpUiScope,
    depth: number
  ): KpUiValue {
    const outer = this.scope
    this.scope = extendKpUiScope(
      scope,
      Object.fromEntries(parameters.map((name, index) => [name, values[index] ?? null]))
    )
    const result = this.run(body, depth + APPLY_DEPTH)
    this.scope = outer
    return result
  }

  private binary(
    operator: KpUiBinaryOperator,
    leftSide: KpUiExpression,
    rightSide: KpUiExpression,
    depth: number
  ): KpUiValue {
    const left = this.run(leftSide, depth)
    switch (operator) {
      case '&&':
        return left ? this.run(rightSide, depth) : left
      case '||':
        return left || this.run(rightSide, depth)
      case '??':
        return left ?? this.run(rightSide, depth)
      case '==':
      case '===':
        return left === this.run(rightSide, depth)
      case '!=':
      case '!==':
        return left !== this.run(rightSide, depth)
      case '<':
      case '>':
      case '<=':
      case '>=':
        return compare(operator, left, this.run(rightSide, depth))
      case '+': {
        const right = this.run(rightSide, depth)
        return typeof left === 'string' || typeof right === 'string'
          ? joined(left, right)
          : arithmetic(operator, left, right)
      }
      case '-':
      case '*':
      case '/':
      case '%':
      case '**':
        return arithmetic(operator, left, this.run(rightSide, depth))
    }
  }
}

/** What handing a value to a function costs beyond the call itself. */
function size(value: KpUiValue): number {
  return isKpUiList(value) ? value.length : 0
}

function compare(operator: '<' | '>' | '<=' | '>=', left: KpUiValue, right: KpUiValue): boolean {
  if (!(isKpUiNumber(left) && isKpUiNumber(right))) {
    if (typeof left !== 'string' || typeof right !== 'string') {
      return false
    }
  }
  switch (operator) {
    case '<':
      return left < right
    case '>':
      return left > right
    case '<=':
      return left <= right
    case '>=':
      return left >= right
  }
}

function joined(left: KpUiValue, right: KpUiValue): string | null {
  if (left === null || right === null || typeof left === 'object' || typeof right === 'object') {
    return null
  }
  return `${left}${right}`.slice(0, KP_UI_LIMITS.stringChars)
}

function arithmetic(
  operator: '+' | '-' | '*' | '/' | '%' | '**',
  left: KpUiValue,
  right: KpUiValue
): number | null {
  if (!isKpUiNumber(left) || !isKpUiNumber(right)) {
    return null
  }
  const result = {
    '+': () => left + right,
    '-': () => left - right,
    '*': () => left * right,
    '/': () => left / right,
    '%': () => left % right,
    '**': () => left ** right
  }[operator]()
  // Division by zero and overflow read as "no value", never as Infinity or NaN.
  return Number.isFinite(result) ? result : null
}

/** What each scope with a budget has already worked out, so drawing again costs nothing. */
const RESULTS = new WeakMap<KpUiScope, Map<KpUiExpression, KpUiValue>>()

/** Always returns: a bad type, an unknown name or a spent step budget is null. */
export function evaluateKpUiExpression(expression: KpUiExpression, scope: KpUiScope): KpUiValue {
  const { budget } = scope
  if (!budget) {
    return new Evaluation(scope).run(expression)
  }
  const known = RESULTS.get(scope) ?? new Map<KpUiExpression, KpUiValue>()
  RESULTS.set(scope, known)
  const before = known.get(expression)
  if (before !== undefined) {
    return before
  }
  const evaluation = new Evaluation(scope)
  const value = evaluation.run(expression, budget.depth)
  budget.steps -= evaluation.used
  known.set(expression, value)
  return value
}
