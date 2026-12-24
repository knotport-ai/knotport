import { KP_UI_LIMITS } from '../kp-ui-limits'
import {
  isKpUiLiteral,
  type KpUiExpression,
  type KpUiLiteral,
  type KpUiValue
} from '../expression/kp-ui-expression'
import { evaluateKpUiExpression } from '../expression/kp-ui-expression-evaluator'
import { EMPTY_KP_UI_SCOPE, type KpUiScope } from '../expression/kp-ui-scope'
import { printKpUiValue, type KpUiValueWords } from '../expression/kp-ui-text-parts'
import { resolveKpUiChoice } from './kp-ui-choice-words'
import type { KpUiNumberSpec, KpUiPropSpec } from './kp-ui-prop-specs'
import { isKpUiCellName, type KpUiElementNode, type KpUiProp } from './kp-ui-document'

const ACTION_NAME = /^[a-z][a-z0-9_]{0,39}$/

/** `applyPlan` and `Apply plan` both mean `apply_plan`. Null when no name can be made of it. */
export function normalizeKpUiAction(value: string): string | null {
  const name = value
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40)
  return ACTION_NAME.test(name) ? name : null
}

function toNumber(value: KpUiValue): number | null {
  const parsed =
    typeof value === 'string' && value.trim() !== '' ? Number(value.replaceAll(',', '')) : value
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null
}

function toFlag(value: KpUiValue): boolean {
  return typeof value === 'string' ? value !== '' && value !== 'false' : Boolean(value)
}

function clampTo(spec: KpUiNumberSpec, value: number): number {
  return Math.min(spec.max, Math.max(spec.min, value))
}

function normalizeLiteral(spec: KpUiPropSpec, value: KpUiLiteral): KpUiLiteral | undefined {
  switch (spec.type) {
    case 'choice':
      return typeof value === 'string' ? resolveKpUiChoice(spec.values, value) : undefined
    case 'number': {
      const parsed = toNumber(value)
      return parsed === null ? undefined : clampTo(spec, parsed)
    }
    case 'flag':
      return toFlag(value)
    case 'cell':
      return typeof value === 'string' && isKpUiCellName(value) ? value : undefined
    case 'action':
      return typeof value === 'string' ? (normalizeKpUiAction(value) ?? undefined) : undefined
    case 'value':
      return typeof value === 'string' ? value.slice(0, KP_UI_LIMITS.stringChars) : value
  }
}

/** A choice between names that are written out, so nothing the reader typed can become one. */
function namesActions(expression: KpUiExpression): boolean {
  if (expression[0] === 'cond') {
    return namesActions(expression[2]) && namesActions(expression[3])
  }
  return (
    expression[0] === 'lit' &&
    typeof expression[1] === 'string' &&
    normalizeKpUiAction(expression[1]) !== null
  )
}

/** The prop as a node keeps it, or undefined when it is dropped and its default stands. */
export function normalizeKpUiProp(spec: KpUiPropSpec, prop: KpUiProp): KpUiProp | undefined {
  if (isKpUiLiteral(prop)) {
    return normalizeLiteral(spec, prop)
  }
  if (spec.type === 'action') {
    return namesActions(prop.$) ? prop : undefined
  }
  return spec.type === 'cell' ? undefined : prop
}

export function readKpUiProp(node: KpUiElementNode, name: string, scope: KpUiScope): KpUiValue {
  const prop = node.p?.[name]
  if (prop === undefined || isKpUiLiteral(prop)) {
    return prop ?? null
  }
  return evaluateKpUiExpression(prop.$, scope)
}

export function readKpUiChoice<T extends string>(
  node: KpUiElementNode,
  name: string,
  values: readonly [T, ...T[]],
  scope: KpUiScope
): T {
  const value = readKpUiProp(node, name, scope)
  return (typeof value === 'string' ? resolveKpUiChoice(values, value) : undefined) ?? values[0]
}

export function readKpUiNumber(
  node: KpUiElementNode,
  name: string,
  spec: KpUiNumberSpec,
  scope: KpUiScope
): number {
  return clampTo(spec, toNumber(readKpUiProp(node, name, scope)) ?? spec.fallback)
}

export function readKpUiFlag(node: KpUiElementNode, name: string, scope: KpUiScope): boolean {
  return toFlag(readKpUiProp(node, name, scope))
}

/** The prop as text, or null when it is missing or has no value. */
export function readKpUiText(
  node: KpUiElementNode,
  name: string,
  scope: KpUiScope,
  words?: KpUiValueWords
): string | null {
  const value = readKpUiProp(node, name, scope)
  return value === null ? null : printKpUiValue(value, words)
}

/** The prop as a finite number, or null when it is missing or is not one. */
export function readKpUiFinite(
  node: KpUiElementNode,
  name: string,
  scope: KpUiScope
): number | null {
  return toNumber(readKpUiProp(node, name, scope))
}

/** The cell a control edits. Fixed when the block compiles, so it needs no scope. */
export function kpUiBoundCell(node: KpUiElementNode): string | null {
  const bind = readKpUiProp(node, 'bind', EMPTY_KP_UI_SCOPE)
  return typeof bind === 'string' ? bind : null
}

export function isKpUiHidden(node: KpUiElementNode, scope: KpUiScope): boolean {
  return node.p?.when !== undefined && readKpUiProp(node, 'when', scope) === false
}
