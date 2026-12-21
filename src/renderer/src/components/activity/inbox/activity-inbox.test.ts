import { describe, expect, it } from 'vitest'
import type { AgentStatusEntry } from '../../../../../shared/agent-status/contracts/agent-status-types'
import type { AgentPaneThread } from '../threads/activity-thread-types'
import { activityInboxKind, isActivityInboxToDo } from './activity-inbox'

const NOW = 1_000_000

function entry(overrides: Partial<AgentStatusEntry> = {}): AgentStatusEntry {
  return {
    state: 'done',
    prompt: '',
    updatedAt: NOW,
    stateStartedAt: NOW - 1000,
    agentType: 'claude',
    paneKey: 'tab-1:leaf-1',
    terminalTitle: 'claude',
    stateHistory: [],
    ...overrides
  }
}

function thread(overrides: Partial<AgentPaneThread>): AgentPaneThread {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: activityInboxKind reads migration and the status fields only.
  return { paneKey: 'a', unread: false, ...overrides } as AgentPaneThread
}

describe('activityInboxKind', () => {
  it('leaves running work out, even with an unread outcome from an earlier turn', () => {
    const working = {
      currentAgentState: 'working' as const,
      currentAgentEntry: entry({ state: 'working' })
    }
    expect(activityInboxKind(thread(working))).toBeNull()
    expect(activityInboxKind(thread({ ...working, unread: true }))).toBeNull()
  })

  it('lists an agent waiting on you as an ask', () => {
    expect(
      activityInboxKind(
        thread({ currentAgentState: 'waiting', currentAgentEntry: entry({ state: 'waiting' }) })
      )
    ).toBe('ask')
  })

  it('keeps a stale wait listed whether or not you have read it', () => {
    const stale = { paneEntry: entry({ state: 'waiting' }) }
    expect(activityInboxKind(thread(stale))).toBe('ask')
    expect(activityInboxKind(thread({ ...stale, unread: true }))).toBe('ask')
  })

  it.each(['Hi!', 'Hi! How can I help you today?'])(
    'lists the unread reply %s as an outcome',
    (lastAssistantMessage) => {
      const finished = thread({
        paneEntry: entry({ state: 'done', prompt: 'hi', lastAssistantMessage }),
        unread: true
      })
      expect(activityInboxKind(finished)).toBe('outcome')
      expect(isActivityInboxToDo(finished)).toBe(false)
    }
  )

  it('never lists a dispatched child worker', () => {
    const orchestration = { taskId: 't', dispatchId: 'd' }
    expect(
      activityInboxKind(
        thread({
          currentAgentState: 'waiting',
          currentAgentEntry: entry({ state: 'waiting', orchestration })
        })
      )
    ).toBeNull()
  })

  it('lists a blocked migration as an ask', () => {
    expect(activityInboxKind(thread({ migrationUnsupportedPtyId: 'pty' }))).toBe('ask')
  })
})

describe('isActivityInboxToDo', () => {
  it('is an agent blocked on you now, read or not', () => {
    const waiting = {
      currentAgentState: 'waiting' as const,
      currentAgentEntry: entry({ state: 'waiting' })
    }
    expect(isActivityInboxToDo(thread(waiting))).toBe(true)
    expect(isActivityInboxToDo(thread({ ...waiting, unread: true }))).toBe(true)
  })

  it('is news, not a to-do, once its agent went quiet or finished', () => {
    expect(
      isActivityInboxToDo(thread({ paneEntry: entry({ state: 'waiting' }), unread: true }))
    ).toBe(false)
    expect(isActivityInboxToDo(thread({ paneEntry: entry({ state: 'done' }), unread: true }))).toBe(
      false
    )
  })

  it('keeps a pane that must be restarted until it is', () => {
    expect(isActivityInboxToDo(thread({ migrationUnsupportedPtyId: 'pty-1' }))).toBe(true)
  })
})
