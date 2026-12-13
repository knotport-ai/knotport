import { useEffect } from 'react'
import type { PrivateModeClient } from './private-mode-rpc'
import type {
  PrivateBotPermissionRecord,
  PrivateBotRunStatus,
  PrivateChatMessage,
  PrivateFileAttachmentItem,
  PrivateModePushEvent
} from './private-mode-types'

function mergeReceivedFiles(
  previous: PrivateFileAttachmentItem[],
  received: readonly Extract<PrivateModePushEvent, { kind: 'file_received' }>[]
): PrivateFileAttachmentItem[] {
  const known = new Set(
    previous.filter((item) => item.status === 'received').map((item) => item.transferId)
  )
  const additions = received
    .filter((item) => !known.has(item.transferId))
    .map((item): PrivateFileAttachmentItem => ({
      transferId: item.transferId,
      fileName: item.fileName,
      mimeType: item.mimeType,
      totalBytes: item.totalBytes,
      fileSha256: item.fileSha256,
      status: 'received',
      transport: item.activeTransport,
      progressPercent: 100,
      createdAt: item.createdAt
    }))
  return additions.length ? [...previous, ...additions] : previous
}

/** Loads initial Private Mode history/bots and subscribes to live P2P events for a peer. */
export function usePrivateModeSubscriptions({
  client,
  peerEndpointId,
  initialMessages,
  setMessages,
  setPrivateBots,
  setActiveBotRuns,
  setFiles
}: {
  client: PrivateModeClient
  peerEndpointId: string
  initialMessages?: PrivateChatMessage[]
  setMessages: React.Dispatch<React.SetStateAction<PrivateChatMessage[]>>
  setPrivateBots: React.Dispatch<React.SetStateAction<PrivateBotPermissionRecord[]>>
  setActiveBotRuns: React.Dispatch<React.SetStateAction<PrivateBotRunStatus[]>>
  setFiles: React.Dispatch<React.SetStateAction<PrivateFileAttachmentItem[]>>
}): void {
  useEffect(() => {
    if (initialMessages !== undefined) {
      return
    }
    let cancelled = false
    void client
      .listPrivateMessages(peerEndpointId, 100)
      .then((rows) => {
        if (!cancelled) {
          setMessages(rows)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [client, initialMessages, peerEndpointId, setMessages])

  useEffect(() => {
    let cancelled = false
    void client
      .listPrivateBots?.(peerEndpointId)
      .then((rows) => {
        if (!cancelled) {
          setPrivateBots(rows)
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [client, peerEndpointId, setPrivateBots])

  useEffect(() => {
    let cancelled = false
    const unsubscribe = client.onEvent?.((event) => {
      if (event.peerEndpointId !== peerEndpointId) {
        return
      }
      if (event.kind === 'message_received') {
        setMessages((prev) =>
          prev.some((existing) => existing.messageId === event.message.messageId)
            ? prev
            : [...prev, event.message]
        )
        return
      }
      if (event.kind === 'bot_run_status') {
        setActiveBotRuns((prev) => {
          if (event.run.state === 'completed' || event.run.state === 'failed') {
            return prev.filter((r) => r.runId !== event.run.runId)
          }
          const idx = prev.findIndex((r) => r.runId === event.run.runId)
          if (idx === -1) {
            return [...prev, event.run]
          }
          const existing = prev[idx]!
          const next = [...prev]
          next[idx] = {
            ...event.run,
            triggerMessageId: event.run.triggerMessageId ?? existing.triggerMessageId,
            startedAt: Math.min(existing.startedAt, event.run.startedAt)
          }
          return next
        })
        return
      }
      if (event.kind === 'bot_permission') {
        setPrivateBots((prev) => [...prev.filter((b) => b.botId !== event.bot.botId), event.bot])
        return
      }
      if (event.kind === 'file_received') {
        setFiles((prev) => mergeReceivedFiles(prev, [event]))
        return
      }
      if (event.kind === 'peer_status' && (event.flushedCount ?? 0) > 0) {
        void client
          .listPrivateMessages(peerEndpointId, 100)
          .then((rows) => setMessages(rows))
          .catch(() => {})
      }
    })
    void client
      .listReceivedFiles?.(peerEndpointId)
      .then((files) => {
        if (!cancelled) {
          setFiles((prev) => mergeReceivedFiles(prev, files))
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
      unsubscribe?.()
    }
  }, [client, peerEndpointId, setActiveBotRuns, setFiles, setMessages, setPrivateBots])
}
