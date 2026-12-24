// What an expression can read, and what it may still cost.
import { KP_UI_LIMITS } from '../kp-ui-limits'
import type { KpUiExpression, KpUiValue } from './kp-ui-expression'

export type KpUiFormula = Extract<KpUiExpression, readonly ['fn', ...unknown[]]>

/** Shared by every expression of a message until one of its cells changes. */
export class KpUiBudget {
  steps: number = KP_UI_LIMITS.blockSteps
  /** How deep the evaluation in progress is, across the cells it reads. */
  depth = 0
  private repeated: number = KP_UI_LIMITS.repeatedElements

  /** How many of `items` may be drawn when each repeats `elements` elements. */
  takeItems(items: number, elements: number): number {
    const allowed = Math.min(items, Math.floor(this.repeated / Math.max(1, elements)))
    this.repeated -= allowed * Math.max(1, elements)
    return allowed
  }
}

export type KpUiScope = {
  /** Reads a state cell by name; null for one that does not exist. */
  readonly get: (name: string) => KpUiValue
  /** The formula a cell holds when it takes arguments. */
  readonly formula?: (name: string) => KpUiFormula | null
  readonly budget?: KpUiBudget
  /** The scope the cells themselves are in, under any names a list added. */
  readonly cells?: KpUiScope
}

export const EMPTY_KP_UI_SCOPE: KpUiScope = { get: () => null }

/** `scope` with a few more names in it, such as the item of a list. */
export function extendKpUiScope(
  scope: KpUiScope,
  names: Readonly<Record<string, KpUiValue>>
): KpUiScope {
  return {
    get: (name) => (Object.hasOwn(names, name) ? (names[name] ?? null) : scope.get(name)),
    cells: scope.cells ?? scope,
    ...(scope.formula ? { formula: scope.formula } : {}),
    ...(scope.budget ? { budget: scope.budget } : {})
  }
}
