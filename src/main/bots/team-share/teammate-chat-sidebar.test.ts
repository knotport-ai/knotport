// `bots.chats.sidebar` as the owner's phone and a teammate's read it, through the real dispatcher,
// runtime, chat host and record store.
import { afterEach, expect, it, vi } from 'vitest'
import type { BotChatSidebar } from '../../../shared/bots/bot-chat-sidebar'
import type { BotChatTreeRead } from '../../../shared/bots/bot-chat-tree'
import { BOT_RUNTIME_CAPABILITIES } from '../../../shared/bot-runtime-capabilities'
import type * as ProfileIndexStore from '../../knotport-profiles/profile-index-store'
import { MOBILE_BOT_RPC_METHODS } from '../../runtime/rpc/server/runtime-rpc-mobile-bot-methods'
import { B, C, O, rig, settleTeammateRig, TEAMMATE } from './teammate-tabs.test-support'

// The rig has no profile index; chat groups are kept per profile.
vi.mock('../../knotport-profiles/profile-index-store', async (actual) => ({
  ...(await actual<typeof ProfileIndexStore>()),
  readExistingActiveKnotportProfile: async () => ({ profile: { id: 'local' } })
}))

afterEach(settleTeammateRig)

const { botId } = TEAMMATE

function rowsOf(sidebar: BotChatSidebar) {
  return [
    ...(sidebar.home ? [sidebar.home] : []),
    ...sidebar.groups.flatMap((group) => group.chats),
    ...sidebar.others,
    ...sidebar.history
  ]
}

async function openRig() {
  const r = await rig()
  r.profile.updateUI({ pinnedBotChatIds: [O, B] })
  return {
    ...r,
    sidebar: async (deviceId: string, activeSessionIds?: string[]) =>
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the dispatcher answers with this method's own declared result.
      (await r.call(
        deviceId,
        'bots.chats.sidebar',
        { botId, ...(activeSessionIds ? { activeSessionIds } : {}) },
        'mobile'
      )) as BotChatSidebar
  }
}

it('is offered to phones', () => {
  expect(BOT_RUNTIME_CAPABILITIES).toContain('bots.chat-sidebar.v1')
  expect(MOBILE_BOT_RPC_METHODS).toContain('bots.chats.sidebar')
})

it('gives the owner their pins and a teammate none of them', async () => {
  const r = await openRig()
  const pinned = (sidebar: BotChatSidebar) =>
    rowsOf(sidebar)
      .filter((row) => row.pinned)
      .map((row) => row.chatId)
      .sort()
  expect(pinned(await r.sidebar('owner-phone'))).toEqual([B, O].sort())

  const theirs = await r.sidebar('mate-phone')
  expect(rowsOf(theirs).map((row) => row.chatId)).toEqual(expect.arrayContaining([B, C, O]))
  expect(pinned(theirs)).toEqual([])
})

it('answers with the rows of bots.chatTree, in the caller’s own groups', async () => {
  const r = await openRig()
  for (const change of [
    { action: 'create', name: 'Work' },
    { action: 'view', mode: 'topic' }
  ]) {
    await r.call('owner-phone', 'bots.chats.group.write', { botId, manual: true, change })
  }
  const sidebar = await r.sidebar('owner-phone')
  expect(sidebar.viewMode).toBe('topic')
  expect(sidebar.groups.map((group) => group.name)).toContain('Work')
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the dispatcher answers with this method's own declared result.
  const tree = (await r.call('owner-phone', 'bots.chatTree', { botId })) as BotChatTreeRead
  const row = rowsOf(sidebar).find((entry) => entry.chatId === O)
  expect(row).toMatchObject(tree.chats.find((chat) => chat.chatId === O)!)

  const theirs = await r.sidebar('mate-phone')
  expect(theirs.viewMode).toBe('time')
  expect(theirs.groups.map((group) => group.name)).not.toContain('Work')
})

it('counts a chat as open for a teammate only while it is on their screen', async () => {
  const r = await openRig()
  await r.reveal('owner-desk', O)
  const tab = (sidebar: BotChatSidebar) => rowsOf(sidebar).find((row) => row.chatId === O)?.tab
  expect(tab(await r.sidebar('mate-phone'))).toBe(false)
  expect(tab(await r.sidebar('mate-phone', [O]))).toBe(true)
})
