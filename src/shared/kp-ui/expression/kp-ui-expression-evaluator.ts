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

/** Reads a state cell by name; null for one that does not exist. */
export type KpUiScope = { readonly get: (name: string) => KpUiValue }

export const EMPTY_KP_UI_SCOPE: KpUiScope = { get: () => null }

class Evaluation {
  private steps: number = KP_UI_LIMITS.evaluationSteps

  constructor(private readonly scope: KpUiScope) {}

  run(expression: KpUiExpression, depth = 0): KpUiValue {
    this.steps -= 1
    // A tree from another device has not been through this parser, so depth is bounded here as well.
    if (this.steps < 0 || depth > KP_UI_LIMITS.expressionNodes) {
      return null
    }
    const next = depth + 1
    switch (expression[0]) {
      case 'lit':
        return expression[1]
      case 'id':
        return this.scope.get(expression[1])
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
    }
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
    const apply = KP_UI_FUNCTIONS.get(name)
    if (!apply) {
      return null
    }
    const result = apply(
      args.slice(0, KP_UI_LIMITS.arrayItems).map((argument) => this.run(argument, depth))
    )
    return typeof result === 'number' && !Number.isFinite(result) ? null : result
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

/** Always returns: a bad type, an unknown name or a spent step budget is null. */
export function evaluateKpUiExpression(expression: KpUiExpression, scope: KpUiScope): KpUiValue {
  return new Evaluation(scope).run(expression)
}
