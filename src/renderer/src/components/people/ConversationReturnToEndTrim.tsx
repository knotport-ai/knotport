// Guarded return-to-end older-history trim mountable inside MessageEditProvider.
import { useSyncExternalStore } from 'react'
import { useMessageEdit } from './message-edit'
import type { StickToBottomStore } from './use-conversation-transcript-bridge'
import { useConversationReturnToEndTrim } from './use-conversation-return-to-end-trim'

export function ConversationReturnToEndTrim({
  hasOlderLoaded,
  stickToBottomStore,
  findOpen,
  selectionMode,
  onTrim
}: {
  hasOlderLoaded: boolean
  stickToBottomStore: StickToBottomStore
  findOpen: boolean
  selectionMode: boolean
  onTrim?: () => void
}): null {
  const stickToBottom = useSyncExternalStore(stickToBottomStore.subscribe, stickToBottomStore.get)
  const edit = useMessageEdit()
  useConversationReturnToEndTrim({
    hasOlderLoaded: Boolean(hasOlderLoaded && onTrim),
    stickToBottom,
    findOpen,
    selectionMode,
    hasActiveEdit: Boolean(edit?.target),
    onTrim: onTrim ?? (() => {})
  })
  return null
}
