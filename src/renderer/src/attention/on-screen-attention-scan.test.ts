import { afterEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { chatPaneKey } from '../../../shared/agent-session/view/chat-pane-address'
import type { Tab } from '../../../shared/workspace-layout/tab-groups/tab-types'
import {
  notifyStructuredAttentionView,
  registerAgentSubjectReadCapture,
  subscribeAgentSubjectReads,
  subscribeStructuredAttentionViews,
  type StructuredSubjectRead
} from './agent-subject-read-actions'
import { startOnScreenAttentionScan } from './on-screen-attention-scan'

const home = 'folder:attention-test'
const main = 'main'
const side = 'side'
const hidden = 'hidden'
const unsubscribes: (() => void)[] = []

function chatTab(entityId: string, groupId = entityId): Tab {
  return {
    id: `tab-${entityId}`,
    groupId,
    entityId,
    worktreeId: home,
    executionHostId: 'local',
    contentType: 'agent-session',
    agentSessionAgent: 'codex',
    label: entityId,
    color: null,
    customLabel: null,
    sortOrder: 0,
    createdAt: 0
  }
}

function view(sessionId: string): StructuredSubjectRead {
  return {
    sessionId,
    target: { kind: 'local' },
    observedCursor: { epoch: 'journal', sequence: 4 },
    observationKey: 'completed-reply',
    observedTurnId: 'reply',
    observedTurnAt: 100
  }
}

function setup(readDesktopAway: (() => Promise<boolean | undefined>) | null = null) {
  const { id: first } = chatTab(main)
  const { id: second } = chatTab(side)
  useAppStore.setState({
    activeView: 'terminal',
    activeWorktreeId: home,
    activeWorkspaceExecutionHostId: 'local',
    layoutByWorktree: {
      [home]: {
        type: 'split',
        direction: 'horizontal',
        first: { type: 'leaf', groupId: main },
        second: { type: 'leaf', groupId: side }
      }
    },
    groupsByWorktree: {
      [home]: [
        { id: main, worktreeId: home, activeTabId: first, tabOrder: [first, chatTab(hidden).id] },
        { id: side, worktreeId: home, activeTabId: second, tabOrder: [second] }
      ]
    },
    unifiedTabsByWorktree: { [home]: [chatTab(main), chatTab(side), chatTab(hidden, main)] },
    readOnScreenAttention: vi.fn()
  })
  const hasFocus = vi.fn(() => true)
  vi.stubGlobal('document', { visibilityState: 'visible', hasFocus })
  let rescan = (): void => {}
  let input = (): void => {}
  const read = vi.fn()
  unsubscribes.push(
    subscribeAgentSubjectReads((reads) => {
      for (const subject of reads) {
        if (subject.structured) {
          read(subject.structured.sessionId)
        }
      }
    }),
    startOnScreenAttentionScan(useAppStore, {
      readDesktopAway,
      subscribeStructuredViews: subscribeStructuredAttentionViews,
      subscribePresenceSignals: (onRescan, onInput) => {
        rescan = onRescan
        input = onInput
        return () => {}
      }
    })
  )
  return { read, hasFocus, rescan, input }
}

afterEach(() => {
  for (const stop of unsubscribes.splice(0)) {
    stop()
  }
  useAppStore.setState(useAppStore.getInitialState(), true)
  vi.unstubAllGlobals()
})

it('reads a direct transcript event on either visible split before capture registration', () => {
  const { read } = setup()
  notifyStructuredAttentionView({
    ...view(main),
    target: { kind: 'environment', environmentId: 'other' }
  })
  notifyStructuredAttentionView(view(hidden))
  expect(read).not.toHaveBeenCalled()
  notifyStructuredAttentionView(view(side))
  notifyStructuredAttentionView(view(main))
  expect(read.mock.calls).toEqual([[side], [main]])
})

it('recaptures on focus return and keeps the manually unread subject protected', () => {
  const { read, hasFocus, rescan } = setup()
  unsubscribes.push(registerAgentSubjectReadCapture(chatPaneKey(main), () => view(main)))
  hasFocus.mockReturnValue(false)
  notifyStructuredAttentionView(view(main))
  expect(read).not.toHaveBeenCalled()
  hasFocus.mockReturnValue(true)
  rescan()
  expect(read).toHaveBeenCalledWith(main)
  read.mockClear()
  useAppStore.setState({ manuallyUnreadTurnsByPaneKey: { [chatPaneKey(main)]: 100 } })
  notifyStructuredAttentionView(view(main))
  expect(read).not.toHaveBeenCalled()
})

it('retains a direct read while presence reports away and uses it on trusted input', async () => {
  const away = vi.fn(async () => true)
  const { read, input } = setup(away)
  notifyStructuredAttentionView(view(main))
  await vi.waitFor(() => expect(away).toHaveBeenCalled())
  expect(read).not.toHaveBeenCalled()
  input()
  expect(read).toHaveBeenCalledWith(main)
})

it('acknowledges the captured visible reply when selecting an already-open running tab', () => {
  const { read } = setup()
  unsubscribes.push(registerAgentSubjectReadCapture(chatPaneKey(hidden), () => view(hidden)))
  expect(read).not.toHaveBeenCalled()
  const groups = useAppStore.getState().groupsByWorktree[home]!
  useAppStore.setState({
    groupsByWorktree: {
      [home]: [{ ...groups[0]!, activeTabId: chatTab(hidden).id }, groups[1]!]
    }
  })
  expect(read.mock.calls).toEqual([[hidden]])
})
