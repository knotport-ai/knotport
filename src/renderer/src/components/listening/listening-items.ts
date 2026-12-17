import { onBotsChanged } from '@/lib/bots-changed-window-event'
import type { BotItem } from '../../../../shared/bots/bot-items'
import { completeListeningItem, useListening } from './listening-store'

/** Receipt-driven reads only. Acknowledging a request is not completion. */
export function watchListeningItems(): () => void {
  const watched = new Map<string, () => void>()
  function sync(): void {
    const keep = new Set<string>()
    for (const [id, thread] of Object.entries(useListening.getState().threads)) {
      const completed = new Set(thread.rows.map((row) => row.completedItem))
      for (const row of thread.rows) {
        const receipt = row.answer?.delegation
        if (!receipt || receipt === 'pending' || !receipt.uid || completed.has(receipt.uid)) {
          continue
        }
        const { bot, uid, sessionId } = receipt
        keep.add(uid)
        if (watched.has(uid)) {
          continue
        }
        let live = true
        async function read(): Promise<void> {
          const { callBotRpc } = await import('@/lib/bot-hosts')
          if (!live) {
            return
          }
          const { item } = await callBotRpc<{ item: BotItem }>(bot, 'bots.items.owner.show', {
            botId: bot.id,
            item: uid,
            newest: true
          })
          if (!live || item.status !== 'done' || item.uid !== uid || item.chat.id !== sessionId) {
            return
          }
          const result = await callBotRpc<{ answer: string | null; chatId: string | null }>(
            bot,
            'bots.request.outcome',
            { messageId: `msg_item_${uid.replaceAll('-', '')}` }
          ).catch(() => null)
          if (live) {
            completeListeningItem(
              id,
              uid,
              item.closeNote || (result?.chatId === sessionId && result.answer) || item.title
            )
          }
        }
        const refresh = () => void read().catch(() => undefined)
        const off = onBotsChanged(refresh, bot.hostId, { botId: bot.id, kinds: ['items', 'chats'] })
        watched.set(uid, () => {
          live = false
          off()
        })
        refresh()
      }
    }
    for (const [key, close] of watched) {
      if (!keep.has(key)) {
        close()
        watched.delete(key)
      }
    }
  }
  sync()
  const off = useListening.subscribe((state, previous) => {
    if (state.threads !== previous.threads) {
      sync()
    }
  })
  return () => {
    off()
    for (const close of watched.values()) {
      close()
    }
  }
}
