import { createContext, useContext } from 'react'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import { kpUiBoundCell, readKpUiProp } from '../../../../../shared/kp-ui/document/kp-ui-props'
import type { KpUiMarkdownWords } from '../../../../../shared/kp-ui/document/kp-ui-markdown'
import type { KpUiValue } from '../../../../../shared/kp-ui/expression/kp-ui-expression'
import type { KpUiScope } from '../../../../../shared/kp-ui/expression/kp-ui-scope'

export type KpUiDecision = {
  /** The node of the button that was pressed, and the item it was drawn for. */
  button: string
  /** `sending` until it is known whether the Bot got it, and `unconfirmed` if that is never known. */
  phase: 'sending' | 'sent' | 'unconfirmed'
}

export type KpUiBlockScope = {
  /** The cells as they are now; replaced whenever one changes. */
  scope: KpUiScope
  /** Which items of which lists this is drawn for; empty outside of one. */
  path: string
  words: KpUiMarkdownWords
  /** What a cell held before the reader changed it. */
  startOf: (name: string) => KpUiValue
  set: (changes: Readonly<Record<string, KpUiValue>>) => void
  /** More of the block may still arrive. */
  arriving: boolean
  /** Drawn to be read, as in a chat other people share: nothing in it may search or tell the Bot. */
  readOnly: boolean
  decision: KpUiDecision | null
  /** Tells the Bot what a button says. Null where nothing can be told. */
  decide: ((button: KpUiElementNode, key: string, scope: KpUiScope) => void) | null
}

export const KpUiBlockContext = createContext<KpUiBlockScope | null>(null)

export function useKpUiBlockScope(): KpUiBlockScope {
  const block = useContext(KpUiBlockContext)
  if (!block) {
    throw new Error('A kp-ui element was drawn outside its block')
  }
  return block
}

/**
 * The cell a control edits. A control that names none gets one under its own node id, which no
 * expression can spell.
 */
export function useKpUiCell(
  node: KpUiElementNode
): [value: KpUiValue, set: (value: KpUiValue) => void] {
  const { scope, set, path } = useKpUiBlockScope()
  const name = kpUiBoundCell(node) ?? `${node.id}${path}`
  return [scope.get(name) ?? readKpUiProp(node, 'value', scope), (value) => set({ [name]: value })]
}

/**
 * The part of a figure that is picked. Picking it again lets go of it only where nothing was picked
 * to begin with, since a block that starts on a part has nothing to say without one.
 */
export function useKpUiPick(
  node: KpUiElementNode
): [picked: string | null, pick: (id: string) => void] {
  const { startOf } = useKpUiBlockScope()
  const [value, setValue] = useKpUiCell(node)
  const picked = value === null || typeof value === 'object' ? null : String(value) || null
  const cell = kpUiBoundCell(node)
  return [
    picked,
    (id) => {
      if (id !== picked) {
        setValue(id)
        return
      }
      // Asked when pressed: the first drawing comes before the block has declared its cells.
      const start = cell === null ? null : startOf(cell)
      if (start === null || start === '') {
        setValue('')
      }
    }
  ]
}
