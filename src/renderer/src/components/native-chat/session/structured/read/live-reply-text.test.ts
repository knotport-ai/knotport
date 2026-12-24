import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AgentJournalRenderItem } from '../../../../../../../shared/agent-session/journal/agent-session-journal-types'
import { noteStreamedTextRevision } from '../../../../../../../shared/agent-session/view/structured-agent-session-streamed-text-rows'
import {
  createReaderSnapshot,
  followLiveReplyText,
  LIST_TEXT_BEAT_MS,
  type LiveReplyFollower
} from './live-reply-text'
import type { StructuredAgentSessionReadSnapshot } from './structured-agent-session-read-owner-contract'

const releases: (() => void)[] = []

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  releases.splice(0).forEach((release) => release())
  vi.useRealTimers()
})

function reply(text: string): AgentJournalRenderItem {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: following a reply reads only its id and its body.
  return {
    itemId: 'reply',
    body: { kind: 'message', role: 'assistant', blocks: [{ type: 'text', text }] }
  } as unknown as AgentJournalRenderItem
}

function snapshot(
  items: readonly AgentJournalRenderItem[],
  state: Record<string, unknown> = {}
): StructuredAgentSessionReadSnapshot {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the reader reads only the members defined here.
  return {
    state: { items, cursor: Symbol('cursor'), activity: null, ...state },
    loadingOlder: false,
    olderHistoryGeneration: 0,
    initialHistoryAutoLoad: true,
    current: true
  } as unknown as StructuredAgentSessionReadSnapshot
}

function follow(follower: LiveReplyFollower): void {
  releases.push(followLiveReplyText('chat', 'reply', follower))
}

function reader(text: string) {
  let latest = snapshot([reply(text)])
  const notify = vi.fn()
  const shown = createReaderSnapshot('chat', () => latest, notify)
  vi.advanceTimersByTime(LIST_TEXT_BEAT_MS)
  return {
    shown,
    notify,
    /** Text revised in place, as a stream event leaves the rows. */
    grow(next: string, state?: Record<string, unknown>): void {
      const items = [reply(next)]
      noteStreamedTextRevision(items, latest.state.items)
      latest = snapshot(items, state)
      shown.changed()
    },
    latest: () => latest
  }
}

it('gives a growing reply to its row and the list the same words at the slower beat', () => {
  const read = reader('One')
  const row = vi.fn(() => true)
  follow(row)
  read.grow('One two')
  read.grow('One two three')
  expect(row.mock.calls).toEqual([['One two'], ['One two three']])
  expect(read.notify.mock.calls.length).toBeLessThanOrEqual(1)
  vi.advanceTimersByTime(LIST_TEXT_BEAT_MS)
  expect(read.shown.get()).toBe(read.latest())
})

it('publishes at once where no row draws the reply, or the row declines', () => {
  const read = reader('One')
  read.grow('One two')
  expect(read.shown.get()).toBe(read.latest())
  follow(() => false)
  read.grow('One two three')
  expect(read.shown.get()).toBe(read.latest())
  expect(read.notify).toHaveBeenCalledTimes(2)
})

it('publishes at once, with all text so far, when anything besides the text changes', () => {
  const read = reader('One')
  follow(() => true)
  read.grow('One two')
  read.grow('One two three', { activity: 'Running a command' })
  expect(read.shown.get()).toBe(read.latest())
})

it('offers the words to every pane drawing the reply', () => {
  const read = reader('One')
  const declining = vi.fn(() => false)
  const taking = vi.fn(() => true)
  follow(declining)
  follow(taking)
  read.grow('One two')
  expect(taking).toHaveBeenCalledWith('One two')
  expect(read.shown.get()).toBe(read.latest())
})
