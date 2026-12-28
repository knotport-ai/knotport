// A message's cells: what its blocks declare, under what the reader has changed.
import { evaluateKpUiExpression } from './expression/kp-ui-expression-evaluator'
import { KP_UI_FUNCTIONS } from './expression/kp-ui-expression-functions'
import { isKpUiListFunction } from './expression/kp-ui-list-functions'
import { KpUiBudget, type KpUiFormula, type KpUiScope } from './expression/kp-ui-scope'
import type { KpUiLiteral, KpUiValue } from './expression/kp-ui-expression'
import type { KpUiStateCell } from './document/kp-ui-document'

export type KpUiReading = KpUiScope & {
  /** The same cells, worked out afresh: adds each name asked for that is not one to `unknown`. */
  readonly noting: (unknown: Set<string>) => KpUiScope
}

/** One immutable reading of the cells. Formulas are worked out when first read, then kept. */
class KpUiStateReading implements KpUiReading {
  private readonly values = new Map<string, KpUiValue>()
  private readonly resolving = new Set<string>()
  readonly budget = new KpUiBudget()

  constructor(
    private readonly held: ReadonlyMap<string, KpUiStateCell>,
    private readonly changed: ReadonlyMap<string, KpUiValue>,
    private readonly unknown?: Set<string>
  ) {}

  readonly noting = (unknown: Set<string>): KpUiScope =>
    new KpUiStateReading(this.held, this.changed, unknown)

  private note(name: string): void {
    if (this.unknown && !this.held.has(name) && !this.changed.has(name)) {
      this.unknown.add(name)
    }
  }

  readonly formula = (name: string): KpUiFormula | null => {
    // Only a call finds the function; read as a value, the same name is a cell.
    if (!KP_UI_FUNCTIONS.has(name) && !isKpUiListFunction(name)) {
      this.note(name)
    }
    const cell = this.changed.has(name) ? undefined : this.held.get(name)
    return cell?.[1] === 'fx' && cell[2][0] === 'fn' ? cell[2] : null
  }

  readonly get = (name: string): KpUiValue => {
    this.note(name)
    const change = this.changed.get(name)
    if (change !== undefined) {
      return change
    }
    const cell = this.held.get(name)
    if (cell?.[1] !== 'fx') {
      return cell?.[2] ?? null
    }
    const known = this.values.get(name)
    if (known !== undefined) {
      return known
    }
    // A formula that reaches itself has no value.
    if (this.resolving.has(name)) {
      return null
    }
    this.resolving.add(name)
    const value = evaluateKpUiExpression(cell[2], this)
    this.resolving.delete(name)
    this.values.set(name, value)
    return value
  }
}

export class KpUiMessageState {
  private readonly blocks = new Map<number, readonly KpUiStateCell[]>()
  private readonly changed = new Map<string, KpUiValue>()
  private readonly listeners = new Set<() => void>()
  private cells: ReadonlyMap<string, KpUiStateCell> = new Map()
  private reading: KpUiReading = new KpUiStateReading(new Map(), new Map())

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly getReading = (): KpUiReading => this.reading

  /** What a cell holds before the reader touches it; null for a formula or an unknown name. */
  readonly startOf = (name: string): KpUiLiteral => {
    const cell = this.cells.get(name)
    return cell && cell[1] !== 'fx' ? cell[2] : null
  }

  /** Takes in a block's declarations. They never undo a value the reader has set. */
  declare(block: number, cells: readonly KpUiStateCell[]): void {
    const known = this.blocks.get(block)
    if (known === cells || (known && JSON.stringify(known) === JSON.stringify(cells))) {
      return
    }
    this.blocks.set(block, cells)
    this.refresh()
  }

  set(changes: Readonly<Record<string, KpUiValue>>): void {
    const entries = Object.entries(changes).filter(
      ([name, value]) => !this.changed.has(name) || this.changed.get(name) !== value
    )
    if (entries.length === 0) {
      return
    }
    for (const [name, value] of entries) {
      this.changed.set(name, value)
    }
    this.refresh()
  }

  private refresh(): void {
    const cells = new Map<string, KpUiStateCell>()
    const inOrder = [...this.blocks].sort(([a], [b]) => a - b).flatMap(([, block]) => block)
    for (const cell of inOrder) {
      const [name, kind] = cell
      const present = cells.get(name)
      if (kind !== 'df' || present === undefined) {
        cells.set(name, cell)
      }
    }
    this.cells = cells
    this.reading = new KpUiStateReading(cells, new Map(this.changed))
    this.listeners.forEach((listener) => listener())
  }
}
