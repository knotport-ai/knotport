import { createContext, useContext } from 'react'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import { kpUiBoundCell, readKpUiProp } from '../../../../../shared/kp-ui/document/kp-ui-props'
import type { KpUiMarkdownWords } from '../../../../../shared/kp-ui/document/kp-ui-markdown'
import type { KpUiValue } from '../../../../../shared/kp-ui/expression/kp-ui-expression'
import type { KpUiScope } from '../../../../../shared/kp-ui/expression/kp-ui-expression-evaluator'

export type KpUiDecision = {
  /** The node of the button that was pressed. */
  button: string
  /** `sending` until it is known whether the Bot got it, and `unconfirmed` if that is never known. */
  phase: 'sending' | 'sent' | 'unconfirmed'
}

export type KpUiBlockScope = {
  /** The cells as they are now; replaced whenever one changes. */
  scope: KpUiScope
  words: KpUiMarkdownWords
  set: (changes: Readonly<Record<string, KpUiValue>>) => void
  /** More of the block may still arrive. */
  arriving: boolean
  decision: KpUiDecision | null
  /** Tells the Bot what a button says. Null where nothing can be told. */
  decide: ((button: KpUiElementNode) => void) | null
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
  const { scope, set } = useKpUiBlockScope()
  const name = kpUiBoundCell(node) ?? node.id
  return [scope.get(name) ?? readKpUiProp(node, 'value', scope), (value) => set({ [name]: value })]
}
