import { createContext, useContext } from 'react'
import type { KpUiMessageState } from '../../../../../shared/kp-ui/kp-ui-state'

export type KpUiMessage = {
  /** The message's row, which its blocks' decisions are kept under. */
  messageId?: string
  /** The 1-based lines of the message that open a block, in order. */
  blockLines: readonly number[]
  /** Shared by the message's blocks, so a control in one can drive a chart in another. */
  state: KpUiMessageState
  /** Drawn to be read: its buttons tell the Bot nothing and its photo searches are not run. */
  readOnly?: boolean
}

export const KpUiMessageContext = createContext<KpUiMessage | null>(null)

export function useKpUiMessage(): KpUiMessage | null {
  return useContext(KpUiMessageContext)
}
