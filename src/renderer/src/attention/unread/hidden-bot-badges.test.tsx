// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { emitBotsChangedWindowEvent } from '@/lib/bots-changed-window-event'
import { emitAgentSubjectReads } from '@/attention/agent-subject-read-actions'
import { createGlobalSettingsFixture } from '../../../../shared/settings/global-settings-test-fixture'
import { MessageUnreadSync } from './MessageUnreadSync'
import { UnreadDockBadgeSync } from './UnreadDockBadgeSync'
import {
  resetActivityUnreadProjectionForTest,
  useActivityUnreadProjection
} from '@/components/activity/inbox/activity-unread-projection'
import { resetMessageCountsForTests, sumUnreadTargets, useMessageCounts } from './message-counts'

const data = vi.hoisted(() => ({
  bot: {
    id: 'side-bot',
    hostId: 'local',
    folderWorkspaceId: 'home',
    chatSessionId: 'unchanged-home'
  },
  sequence: 0
}))
vi.mock('./conversation-notifications', () => ({ useConversationNotifications: () => {} }))
vi.mock('@/components/people/use-people', () => ({
  usePeople: () => ({ snapshot: { kind: 'off' } })
}))
vi.mock('@/components/people/use-chat-store-selection', () => ({
  useChatStoreSelection: (select: (s: { status: 'off' }) => unknown) => select({ status: 'off' })
}))
vi.mock('@/lib/bot-catalog', () => ({
  useBots: () => [data.bot],
  useBotHomeWorkspaces: () => [{ id: 'home' }]
}))
vi.mock('@/lib/bot-group-list', () => ({ useBotGroups: () => [] }))
vi.mock('@/components/bots/bot-sidebar-entry-keys', () => ({
  getHostKeyedBotSidebarEntries: () => [
    { kind: 'bot', id: 'local/side-bot', bot: data.bot, home: { isUnread: false } }
  ]
}))
vi.mock('@/components/bots/bot-read-authority', () => ({
  callBotRpcWithAuthority: async () => ({
    authority: { kind: 'local' },
    result: {
      chats: [
        {
          chatId: 'side',
          origin: 'side',
          live: 'idle',
          title: 'Side chat',
          lastActiveAt: 10,
          unread: false,
          replyHistory: {
            baseline: 0,
            paneKey: 'side-pane',
            sequence: data.sequence,
            turns: Array.from({ length: data.sequence }, (_, i) => ({ id: String(i), at: 100 + i }))
          },
          running: [],
          finished: [],
          closed: false
        }
      ],
      workspaceChats: {}
    }
  })
}))
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  useAppStore.setState({ settings: null })
  resetMessageCountsForTests()
  resetActivityUnreadProjectionForTest()
  localStorage.clear()
})
const rowCount = (): number => useMessageCounts.getState().rows.get('local/side-bot') ?? 0
const messageCount = (): number =>
  sumUnreadTargets(useMessageCounts.getState().targets.get('local/side-bot') ?? [])
it('counts a hidden side-chat change on its bot row and the Dock before reveal, persists a scoped read, and never reaches the bell', async () => {
  vi.useFakeTimers()
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  const setBadge = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('api', { app: { setUnreadDockBadgeCount: setBadge } })
  const settings = createGlobalSettingsFixture()
  useAppStore.setState({
    settings: { ...settings, notifications: { ...settings.notifications, dockUnreadBadge: true } }
  })
  const view = () =>
    render(
      <>
        <MessageUnreadSync />
        <UnreadDockBadgeSync />
      </>
    )
  const first = view()
  await act(() => vi.advanceTimersByTimeAsync(0))
  expect(rowCount()).toBe(0)
  expect(setBadge).toHaveBeenLastCalledWith(0, true)
  data.sequence = 2
  await act(async () => {
    emitBotsChangedWindowEvent('local', { botIds: [data.bot.id], kinds: ['chats'] })
    await vi.advanceTimersByTimeAsync(1100)
  })
  expect(document.visibilityState).toBe('hidden')
  // The bot's own row and the Dock count its two replies as unread conversations; Activity lists no chat
  // reply, so the bell's projection stays at zero.
  expect(rowCount()).toBe(2)
  expect(messageCount()).toBe(2)
  expect(setBadge).toHaveBeenLastCalledWith(2, true)
  expect(useActivityUnreadProjection.getState().count).toBe(0)
  const read = (target: { kind: 'local' } | { kind: 'environment'; environmentId: string }) =>
    emitAgentSubjectReads(
      ['side-pane'],
      [
        {
          subjectKey: 'side-pane',
          structured: {
            target,
            sessionId: 'side',
            observationKey: 'observed',
            observedTurnId: '1',
            observedCursor: { epoch: 'one', sequence: 246 }
          }
        }
      ]
    )
  act(() => read({ kind: 'environment', environmentId: 'other' }))
  expect(rowCount()).toBe(2)
  act(() => read({ kind: 'local' }))
  expect(rowCount()).toBe(0)
  expect(setBadge).toHaveBeenLastCalledWith(0, true)
  first.unmount()
  view()
  await act(() => vi.advanceTimersByTimeAsync(1100))
  expect(rowCount()).toBe(0)
  data.sequence = 3
  await act(async () => {
    emitBotsChangedWindowEvent('local', { botIds: [data.bot.id], kinds: ['status'] })
    await vi.advanceTimersByTimeAsync(1100)
  })
  expect(rowCount()).toBe(1)
  expect(setBadge).toHaveBeenLastCalledWith(1, true)
  expect(useActivityUnreadProjection.getState().count).toBe(0)
  expect(document.visibilityState).toBe('hidden')
})
