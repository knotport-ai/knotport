// @vitest-environment happy-dom
import { expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { publishBots, readBots } from '@/lib/bot-catalog-snapshot'
import { fixtureCos } from '../../component-fixtures/fixture-bot-panel'
import { botRefKey } from '@/lib/bot-hosts'
import { createBotHostRead } from './bot-host-read-store'
import { botChatCacheGuard } from './bot-chat-cache-guard'
import type { BotChatTreeRead } from '../../../../shared/bots/bot-chat-tree'

const request = vi.hoisted(() => vi.fn())
vi.mock('./bot-read-authority', () => ({ callBotRpcWithAuthority: request }))

it('keeps the last complete read on transient failure and rejects late results across viewers and revocation', async () => {
  const bot = { ...fixtureCos, id: 'cache-test' }
  const catalog = readBots()
  publishBots([bot])
  const key = botRefKey(bot)
  const tree = { chats: [], workspaceChats: { work: 'private' } }
  const read = createBotHostRead<BotChatTreeRead>(
    'bots.chatTree',
    (item) => item,
    'read failed',
    ['chats'],
    0,
    botChatCacheGuard
  )
  const stop = read.subscribe(bot, () => {})
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  const original = useAppStore.getState().activeKnotportProfileId
  try {
    request.mockResolvedValueOnce({ result: tree })
    await read.requestSettled(bot)
    request.mockRejectedValueOnce(new Error('temporarily unavailable'))
    await read.requestSettled(bot)
    expect(read.snapshot(key)).toEqual(tree)
    expect(read.refreshFailed(key)).toBe(true)
    const old = Promise.withResolvers<{ result: BotChatTreeRead }>()
    request
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce({ result: { chats: [], workspaceChats: {} } })
    const inFlight = read.requestSettled(bot)
    await Promise.resolve()
    useAppStore.setState({ activeKnotportProfileId: 'other-viewer' })
    expect(read.snapshot(key)).toBeNull()
    old.resolve({ result: tree })
    expect(await inFlight).toEqual({ ok: false })
    await vi.waitFor(() => expect(read.snapshot(key)?.workspaceChats).toEqual({}))
    request.mockRejectedValueOnce({ code: 'forbidden' })
    await read.requestSettled(bot)
    expect(read.snapshot(key)).toBeNull()
    expect(read.state(key)).toBe('failed')
    request.mockResolvedValueOnce({ result: tree })
    await read.requestSettled(bot)
    expect(read.snapshot(key)).toEqual(tree)
    stop()
    publishBots([])
    expect(read.snapshot(key)).toBeNull()
  } finally {
    stop()
    useAppStore.setState({ activeKnotportProfileId: original })
    publishBots(catalog)
    error.mockRestore()
  }
})
