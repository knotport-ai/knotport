import { beforeEach, expect, it, vi } from 'vitest'
import { BotItemsAdd } from '../../../../shared/rpc-contract/bots-items-params'
import type { RpcContext } from '../core'
import type { BotItemWriter } from './bots-items-caller'
import { addHandoffItem } from './bots-items-handoff'

const { origin, write } = vi.hoisted(() => ({ origin: vi.fn(), write: vi.fn() }))
vi.mock('../../../bots/bot-conversation-acts-for', () => ({ readBotConversationActsFor: origin }))
vi.mock('./bots-items-write-support', () => ({ writeResult: write }))
const add = vi.fn()
const get = vi.fn()
const views = vi.fn()
const handoff = {
  botId: 'scout',
  sessionId: 'live',
  requestId: '0193a600-0000-7000-8000-000000000102'
}
const params = BotItemsAdd.parse({ title: 'Review', description: 'Planning', handoff })
const writer: BotItemWriter = {
  bot: {
    id: 'scout',
    hostId: 'local',
    name: 'Scout',
    folder: 'scout',
    folderWorkspaceId: 'scout',
    agent: 'claude',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    slack: null,
    linear: null,
    github: null,
    createdAt: 1,
    updatedAt: 1,
    chatSessionId: 'home'
  },
  actor: { kind: 'bot', botId: 'scout', chatId: 'root' },
  sessionId: 'live',
  source: { kind: 'chat', title: 'Review' },
  actsForAccounts: null
}
function owner(): RpcContext {
  const context = {
    caller: { kind: 'desktop' },
    callerScope: { kind: 'owner' },
    runtime: { botItems: { store: () => ({ add, get }), views } }
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the caller and Item store are complete for this isolated handler, with origin and writeResult mocked.
  return context as unknown as RpcContext
}
beforeEach(() => {
  vi.resetAllMocks()
  origin.mockReturnValue({ actsFor: [{ kind: 'owner' }] })
})
it('links the task to the canonical chat and returns the same item on a lost receipt', async () => {
  const item = {
    uid: handoff.requestId,
    chatId: 'root',
    ownerBotId: 'scout',
    title: 'Review',
    description: 'Planning'
  }
  write.mockResolvedValue({ item })
  views.mockResolvedValue([item])
  await addHandoffItem(handoff, params, owner(), writer)
  expect(add).toHaveBeenCalledWith(
    expect.objectContaining({ ...item, source: writer.source, actsFor: [{ kind: 'owner' }] }),
    writer.actor
  )
  get.mockResolvedValue(item)
  await expect(addHandoffItem(handoff, params, owner(), writer)).resolves.toMatchObject({
    item,
    unchanged: true
  })
  expect(add).toHaveBeenCalledTimes(1)
  await expect(
    addHandoffItem(handoff, { ...params, title: 'Changed' }, owner(), writer)
  ).rejects.toThrow()
})
it('refuses unverified, delegated, stale or cross-bot destinations before item storage', async () => {
  const context = owner()
  for (const caller of [
    { ...context, caller: undefined },
    { ...context, pairedDeviceId: 'peer' },
    { ...context, callerScope: { kind: 'mobile' as const } }
  ]) {
    await expect(addHandoffItem(handoff, params, caller, writer)).rejects.toThrow()
  }
  for (const target of [
    { ...writer, sessionId: 'different' },
    { ...writer, actsForAccounts: ['other'] },
    { ...writer, bot: { ...writer.bot, id: 'other' } },
    { ...writer, bot: { ...writer.bot, paused: true } }
  ]) {
    await expect(addHandoffItem(handoff, params, context, target)).rejects.toThrow()
  }
  origin.mockReturnValue(undefined)
  await expect(addHandoffItem(handoff, params, context, writer)).rejects.toThrow()
  expect(get).not.toHaveBeenCalled()
  expect(add).not.toHaveBeenCalled()
})
