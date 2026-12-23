// A message's cells: what its blocks declare, under what the reader has changed.
import {
  EMPTY_KP_UI_SCOPE,
  evaluateKpUiExpression,
  type KpUiScope
} from './expression/kp-ui-expression-evaluator'
import type { KpUiValue } from './expression/kp-ui-expression'
import type { KpUiStateCell } from './document/kp-ui-document'

/** One immutable reading of the cells. Formulas are worked out when first read, then kept. */
class KpUiStateReading implements KpUiScope {
  private readonly values = new Map<string, KpUiValue>()
  private readonly resolving = new Set<string>()

  constructor(
    private readonly cells: ReadonlyMap<string, KpUiStateCell>,
    private readonly changed: ReadonlyMap<string, KpUiValue>
  ) {}

  readonly get = (name: string): KpUiValue => {
    const change = this.changed.get(name)
    if (change !== undefined) {
      return change
    }
    const cell = this.cells.get(name)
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
  private reading: KpUiScope = EMPTY_KP_UI_SCOPE

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly getReading = (): KpUiScope => this.reading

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
    this.reading = new KpUiStateReading(cells, new Map(this.changed))
    this.listeners.forEach((listener) => listener())
  }
}
