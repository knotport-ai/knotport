// The expression tree is the contract every platform evaluates: plain JSON arrays, no code.

export type KpUiLiteral = string | number | boolean | null

export const KP_UI_UNARY_OPERATORS = ['!', '-', '+'] as const
export type KpUiUnaryOperator = (typeof KP_UI_UNARY_OPERATORS)[number]

/** Binding strength of each binary operator; a higher number binds tighter. */
export const KP_UI_BINARY_PRECEDENCE = {
  '||': 2,
  '??': 2,
  '&&': 3,
  '==': 4,
  '!=': 4,
  '===': 4,
  '!==': 4,
  '<': 5,
  '>': 5,
  '<=': 5,
  '>=': 5,
  '+': 6,
  '-': 6,
  '*': 7,
  '/': 7,
  '%': 7,
  '**': 9
} as const
export type KpUiBinaryOperator = keyof typeof KP_UI_BINARY_PRECEDENCE

export type KpUiExpression =
  | readonly ['lit', KpUiLiteral]
  | readonly ['id', string]
  | readonly ['arr', readonly KpUiExpression[]]
  | readonly ['obj', readonly (readonly [string, KpUiExpression])[]]
  | readonly ['un', KpUiUnaryOperator, KpUiExpression]
  | readonly ['bin', KpUiBinaryOperator, KpUiExpression, KpUiExpression]
  | readonly ['cond', KpUiExpression, KpUiExpression, KpUiExpression]
  | readonly ['mem', KpUiExpression, string]
  | readonly ['idx', KpUiExpression, KpUiExpression]
  | readonly ['call', string, readonly KpUiExpression[]]
  /** `x => body`. Never a value: it is only applied, by a list function or by the cell's name. */
  | readonly ['fn', readonly string[], KpUiExpression]

export type KpUiRecord = { readonly [key: string]: KpUiValue }
export type KpUiValue = KpUiLiteral | readonly KpUiValue[] | KpUiRecord

export function isKpUiBinaryOperator(value: string): value is KpUiBinaryOperator {
  return Object.hasOwn(KP_UI_BINARY_PRECEDENCE, value)
}

export function isKpUiUnaryOperator(value: string): value is KpUiUnaryOperator {
  return value === '!' || value === '-' || value === '+'
}

/** Names that reach an object's prototype. They are refused wherever a key can be written. */
const PROTOTYPE_KEYS = new Set(['__proto__', 'prototype', 'constructor'])

export function isKpUiSafeKey(key: string): boolean {
  return !PROTOTYPE_KEYS.has(key)
}

export function isKpUiList(value: KpUiValue): value is readonly KpUiValue[] {
  return Array.isArray(value)
}

export function isKpUiRecord(value: KpUiValue): value is KpUiRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function isKpUiLiteral(value: unknown): value is KpUiLiteral {
  return (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean' ||
    (typeof value === 'number' && Number.isFinite(value))
  )
}

/** Whether the expression reads any state cell; one that does not has a single, fixed value. */
export function readsKpUiState(expression: KpUiExpression): boolean {
  switch (expression[0]) {
    case 'lit':
      return false
    case 'id':
      return true
    case 'arr':
      return expression[1].some(readsKpUiState)
    case 'obj':
      return expression[1].some(([, value]) => readsKpUiState(value))
    case 'un':
      return readsKpUiState(expression[2])
    case 'bin':
      return readsKpUiState(expression[2]) || readsKpUiState(expression[3])
    case 'cond':
      return (
        readsKpUiState(expression[1]) ||
        readsKpUiState(expression[2]) ||
        readsKpUiState(expression[3])
      )
    case 'mem':
      return readsKpUiState(expression[1])
    case 'idx':
      return readsKpUiState(expression[1]) || readsKpUiState(expression[2])
    case 'call':
      return expression[2].some(readsKpUiState)
    case 'fn':
      return true
  }
}
