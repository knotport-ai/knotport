import { describe, expect, it } from 'vitest'
import type { HostAccessRequest } from '@/lib/bot-access-requests'
import type { ContactRequestView } from '@/components/people/people-view-model'
import type { AgentPaneThread } from '../threads/activity-thread-types'
import type { ActivityInboxEntry } from './activity-inbox-entries'
import { filterActivityInboxEntries } from './activity-inbox-filters'
import {
  countActivityUnread,
  EMPTY_ACTIVITY_UNREAD_PROJECTION,
  hasActivityUnreadNews,
  isListedUnderActivityUnreads,
  publishActivityUnreadProjection,
  resetActivityUnreadProjectionForTest,
  selectActivityNeedsYouCount,
  selectActivityUnreadCount,
  selectActivityUnreadEntries,
  useActivityUnreadProjection
} from './activity-unread-projection'

type AgentEntry = Extract<ActivityInboxEntry, { kind: 'agent' }>

function agent(
  key: string,
  overrides: Partial<Pick<AgentEntry, 'read' | 'ask' | 'todo' | 'gone' | 'openedOnly'>> = {}
): ActivityInboxEntry {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the projection reads only the entry's flags, never the thread.
  const thread = { paneKey: key, unread: !(overrides.read ?? false) } as unknown as AgentPaneThread
  return {
    kind: 'agent',
    key: `agent:${key}`,
    at: 1_000,
    thread,
    ask: overrides.ask ?? false,
    read: overrides.read ?? false,
    bot: null,
    ...(overrides.todo ? { todo: true } : {}),
    ...(overrides.gone ? { gone: true } : {}),
    ...(overrides.openedOnly ? { openedOnly: true } : {})
  }
}

function item(key: string, read: boolean, todo = false): ActivityInboxEntry {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a partial fixture holding only the fields the projection reads.
  return {
    kind: 'item',
    key: `item:${key}`,
    at: 1_000,
    read,
    ...(todo ? { todo: true } : {})
  } as unknown as ActivityInboxEntry
}

function access(key: string): ActivityInboxEntry {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the projection never reads the request.
  const request = { requestId: key } as unknown as HostAccessRequest
  return { kind: 'access', key: `access:${key}`, at: 1_000, request, bot: null }
}

function friend(key: string): ActivityInboxEntry {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the projection never reads the request.
  const request = { id: key } as unknown as ContactRequestView
  return { kind: 'friend-request', key: `friend-request:${key}`, at: 1_000, request }
}

const EVERY_KIND: readonly ActivityInboxEntry[] = [
  agent('unread'),
  agent('read', { read: true }),
  agent('ask-unread', { ask: true }),
  agent('ask-read', { ask: true, read: true }),
  agent('todo-read', { ask: true, todo: true, read: true }),
  agent('gone-unread', { gone: true }),
  agent('opened-only-unread', { openedOnly: true }),
  item('unread', false),
  item('read', true),
  item('todo', true, true),
  access('a1'),
  friend('f1')
]

describe('selectActivityUnreadEntries', () => {
  it('is exactly what Unreads lists with nothing opened, kept or filtered', () => {
    const listed = filterActivityInboxEntries(EVERY_KIND, {
      unreadsOnly: true,
      keptWhileUnreadsOnly: new Set(),
      statusFilter: 'all',
      searchQuery: ''
    })
    const unread = selectActivityUnreadEntries(EVERY_KIND)
    // The inbox's own filter keeps the opened-only row (it was opened); the count never counts it.
    expect(listed.filter((entry) => !entry.openedOnly)).toEqual(unread)
    expect(unread.map((entry) => entry.key)).toEqual([
      'agent:unread',
      'agent:ask-unread',
      'agent:todo-read',
      'item:unread',
      'item:read',
      'item:todo',
      'access:a1',
      'friend-request:f1'
    ])
  })

  it('leaves out read news, a gone row and an opened-only row', () => {
    expect(isListedUnderActivityUnreads(agent('read', { read: true }))).toBe(false)
    expect(isListedUnderActivityUnreads(agent('gone', { gone: true }))).toBe(false)
    expect(isListedUnderActivityUnreads(agent('ask-read', { ask: true, read: true }))).toBe(false)
    expect(isListedUnderActivityUnreads(agent('opened', { openedOnly: true }))).toBe(true)
    expect(selectActivityUnreadEntries([agent('opened', { openedOnly: true })])).toEqual([])
  })
})

describe('hasActivityUnreadNews', () => {
  it('enables Mark all read only for unread news among the unread rows', () => {
    expect(hasActivityUnreadNews([])).toBe(false)
    // To-dos and requests are answered, not read: nothing to mark.
    expect(
      hasActivityUnreadNews([
        agent('todo', { ask: true, todo: true }),
        item('todo', false, true),
        access('a1'),
        friend('f1')
      ])
    ).toBe(false)
    // An item still in Needs you is listed read: nothing to mark either.
    expect(hasActivityUnreadNews([item('read', true)])).toBe(false)
    expect(hasActivityUnreadNews([agent('unread')])).toBe(true)
    expect(hasActivityUnreadNews([item('unread', false)])).toBe(true)
  })
})

describe('countActivityUnread', () => {
  it('counts every unread row plus the approval cards', () => {
    const unread = selectActivityUnreadEntries(EVERY_KIND)
    expect(countActivityUnread(unread, 0)).toBe(8)
    expect(countActivityUnread(unread, 2)).toBe(10)
    expect(countActivityUnread([], 0)).toBe(0)
  })
})

it('counts live agent needs and approvals without counting completed turns or People requests', () => {
  const unread = selectActivityUnreadEntries(EVERY_KIND)
  expect(
    selectActivityNeedsYouCount({
      ...EMPTY_ACTIVITY_UNREAD_PROJECTION,
      unread,
      approvals: 2
    })
  ).toBe(7)
})

describe('useActivityUnreadProjection', () => {
  it('starts empty and replaces wholesale on publish', () => {
    resetActivityUnreadProjectionForTest()
    expect(useActivityUnreadProjection.getState()).toBe(EMPTY_ACTIVITY_UNREAD_PROJECTION)
    expect(selectActivityUnreadCount(useActivityUnreadProjection.getState())).toBe(0)
    const unread = [agent('unread')]
    publishActivityUnreadProjection({
      ...EMPTY_ACTIVITY_UNREAD_PROJECTION,
      entries: unread,
      unread,
      approvals: 1,
      count: countActivityUnread(unread, 1)
    })
    expect(selectActivityUnreadCount(useActivityUnreadProjection.getState())).toBe(2)
    resetActivityUnreadProjectionForTest()
    expect(useActivityUnreadProjection.getState().count).toBe(0)
  })
})
