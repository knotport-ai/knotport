import { useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { kpUiBlockLines } from '../../../../../shared/kp-ui/compiler/kp-ui-message-blocks'
import { KpUiMessageState } from '../../../../../shared/kp-ui/kp-ui-state'
import { useNativeChatViewMemory } from '../pane/ownership/native-chat-view-memory'
import { KpUiMessageContext } from './kp-ui-message-context'

/** How many messages of a chat tab keep what the reader set in them. */
const KEPT_MESSAGES = 64

/** Gives one reply's visual blocks their shared state, which outlives the row's mount. */
export function KpUiMessageScope({
  messageId,
  content,
  children
}: {
  messageId: string
  content: string
  children: ReactNode
}): React.JSX.Element {
  const lineList = kpUiBlockLines(content).join()
  const hasBlocks = lineList !== ''
  const [fresh] = useState(() => new KpUiMessageState())
  const { saved, write } = useNativeChatViewMemory<KpUiMessageState>(
    hasBlocks ? `kp-ui-state:${messageId}` : undefined,
    KEPT_MESSAGES
  )
  const state = saved ?? fresh
  useLayoutEffect(() => {
    if (hasBlocks) {
      write(state)
    }
  }, [hasBlocks, write, state])
  const value = useMemo(
    () => ({
      messageId,
      state,
      blockLines: lineList === '' ? [] : lineList.split(',').map(Number)
    }),
    [messageId, state, lineList]
  )
  return <KpUiMessageContext.Provider value={value}>{children}</KpUiMessageContext.Provider>
}
