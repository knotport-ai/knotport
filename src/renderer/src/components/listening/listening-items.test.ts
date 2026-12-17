// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { makeTestBot } from '../../../../shared/bots/bot.test-fixture'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import { watchListeningItems } from './listening-items'
import {
  appendListening,
  beginListening,
  changeListening,
  clearListening,
  updateListeningThread,
  useListening
} from './listening-store'

const read = vi.hoisted(() => vi.fn())
vi.mock('@/lib/bot-hosts', () => ({ callBotRpc: read }))
afterEach(() => {
  clearListening()
  vi.clearAllMocks()
})
it('appends one receipt-bound takeaway to the original chat across stop and repeated notices', async () => {
  const bot = makeTestBot({ id: 'owner' })
  const original = {
    id: 'chat',
    bot,
    source: 'Demo',
    ai: null,
    bundle: 'demo',
    generation: 0,
    mic: false
  }
  const off = watchListeningItems()
  try {
    beginListening(original)
    const run = useListening.getState().active!.run
    appendListening(run)
    appendListening(run, { reason: 'Review', draft: 'Draft', task: 'Compare options' })
    expect(read).not.toHaveBeenCalled()
    let status = 'working'
    read.mockImplementation(async (_bot, method) =>
      method === 'bots.items.owner.show'
        ? { item: { uid: 'receipt', chat: { id: 'child' }, status } }
        : { chatId: 'child', answer: 'Option two costs less.' }
    )
    updateListeningThread('chat', (thread) => ({
      ...thread,
      rows: thread.rows.map((row) => ({
        ...row,
        answer: {
          scope: 'Compare options',
          drafted: false,
          delegation: { bot, sessionId: 'child', uid: 'receipt' }
        }
      }))
    }))
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce())
    expect(useListening.getState().threads.chat?.rows).toHaveLength(1)
    changeListening('chat', 'stop')
    beginListening({ ...original, id: 'other' })
    status = 'done'
    for (let i = 0; i < 2; i++) {
      emitBotsChangedWindowEvent(bot.hostId, { kinds: ['items'], botIds: [bot.id] })
    }
    await vi.waitFor(() => expect(useListening.getState().threads.chat?.rows).toHaveLength(2))
    expect(useListening.getState().threads.chat?.rows.at(-1)?.text).toBe('Option two costs less.')
    expect(useListening.getState().threads.other?.rows).toHaveLength(0)
  } finally {
    off()
  }
})
