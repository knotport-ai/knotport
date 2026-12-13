// Encrypted Private Mode voice message send helper.
import {
  encodePrivateVoiceMessageBody,
  type ChatVoiceAttachment
} from '../../../../../shared/conversations/chat-attachments'
import { PrivateModeRpcError, type PrivateModeClient } from './private-mode-rpc'
import type { PrivateChatMessage, PrivatePeerStatus } from './private-mode-types'

export async function dispatchPrivateModeVoiceMessage({
  voice,
  peerEndpointId,
  replyToMessageId,
  threadId,
  status,
  client,
  clearQuote,
  setMessages,
  onStatusChange,
  onError
}: {
  voice: ChatVoiceAttachment
  peerEndpointId: string
  replyToMessageId?: string
  threadId?: string
  status: PrivatePeerStatus
  client: PrivateModeClient
  clearQuote: () => void
  setMessages: React.Dispatch<React.SetStateAction<PrivateChatMessage[]>>
  onStatusChange?: (next: PrivatePeerStatus) => void
  onError: (message: string) => void
}): Promise<void> {
  try {
    const result = await client.sendPrivateMessage({
      peerEndpointId,
      body: encodePrivateVoiceMessageBody(voice),
      ...(replyToMessageId ? { replyToMessageId } : {}),
      ...(threadId ? { threadId } : {})
    })
    clearQuote()
    setMessages((prev) =>
      prev.some((existing) => existing.messageId === result.message.messageId)
        ? prev
        : [...prev, result.message]
    )
    onStatusChange?.({
      ...status,
      activeTransport: result.activeTransport,
      pendingOutboxCount: result.delivered
        ? status.pendingOutboxCount
        : status.pendingOutboxCount + 1
    })
  } catch (err: unknown) {
    if (err instanceof PrivateModeRpcError && err.code === 'KEY_CHANGED') {
      onStatusChange?.({ ...status, trustState: 'KEY_CHANGED' })
    } else {
      onError(err instanceof Error ? err.message : String(err))
    }
  }
}
