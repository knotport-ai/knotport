import type { AgentJournalRenderItem } from '../../../../../../../shared/agent-session/journal/agent-session-journal-types'
import { rowsBesideStreamedText } from '../../../../../../../shared/agent-session/view/structured-agent-session-streamed-text-rows'
import type { StructuredAgentSessionReadSnapshot } from './structured-agent-session-read-owner-contract'

// A streaming reply grows about sixteen times a second. Drawn through the transcript, each growth renders the whole
// list, every mounted row's menus and tooltips included, for words only one row shows. So a drawn row can take its own
// text straight from the read, and the list gets the same text at a slower beat.

/** Takes a reply's newest text. False when the row can't draw it alone, so the list must render it. */
export type LiveReplyFollower = (text: string) => boolean

/** How long the list may go without a reply's newest words while its row draws them. */
export const LIST_TEXT_BEAT_MS = 1500

const followers = new Map<string, Map<string, Set<LiveReplyFollower>>>()

/** A drawn row that takes its reply's text itself. Returns the release. */
export function followLiveReplyText(
  sessionId: string,
  itemId: string,
  follower: LiveReplyFollower
): () => void {
  const byItem = followers.get(sessionId) ?? new Map<string, Set<LiveReplyFollower>>()
  followers.set(sessionId, byItem)
  const ofItem = byItem.get(itemId) ?? new Set<LiveReplyFollower>()
  byItem.set(itemId, ofItem)
  ofItem.add(follower)
  return () => {
    ofItem.delete(follower)
    if (ofItem.size === 0 && byItem.get(itemId) === ofItem) {
      byItem.delete(itemId)
    }
    if (byItem.size === 0 && followers.get(sessionId) === byItem) {
      followers.delete(sessionId)
    }
  }
}

/** The words of a reply that is one stretch of text; any other shape is the list's to draw. */
function replyText(item: AgentJournalRenderItem): string | null {
  const { body } = item
  const block =
    body.kind === 'message' && body.role === 'assistant' && body.blocks.length === 1
      ? body.blocks[0]
      : undefined
  return block?.type === 'text' ? block.text : null
}

function rowsTakeText(sessionId: string, item: AgentJournalRenderItem): boolean {
  const rows = followers.get(sessionId)?.get(item.itemId)
  const text = rows && replyText(item)
  if (!rows || text == null) {
    return false
  }
  // Every drawing takes it, even once one has declined: a pane beside it may still draw it alone.
  let taken = true
  for (const row of rows) {
    taken = row(text) && taken
  }
  return taken
}

/** Fields a text-only event moves without changing anything a reader draws. */
const MOVES_WITH_TEXT = new Set(['items', 'cursor', 'fence', 'hostClock'])

function sameBesides<T extends object>(before: T, after: T, moves: ReadonlySet<string>): boolean {
  const prior = new Map<string, unknown>(Object.entries(before))
  const next = new Map<string, unknown>(Object.entries(after))
  return [...new Set([...prior.keys(), ...next.keys()])].every(
    (key) => moves.has(key) || Object.is(prior.get(key), next.get(key))
  )
}

const ONLY_STATE = new Set(['state'])

/** The replies `after` grew since `before`, when growing them is all that happened between the two. */
function grownReplies(
  before: StructuredAgentSessionReadSnapshot,
  after: StructuredAgentSessionReadSnapshot
): AgentJournalRenderItem[] | null {
  const from = before.state.items
  const to = after.state.items
  if (
    from.length !== to.length ||
    rowsBesideStreamedText(from) !== rowsBesideStreamedText(to) ||
    !sameBesides(before, after, ONLY_STATE) ||
    !sameBesides(before.state, after.state, MOVES_WITH_TEXT)
  ) {
    return null
  }
  return to.filter((item, index) => item !== from[index])
}

/**
 * What the transcript renders from: the read's snapshot, except that while the rows of the growing replies draw them,
 * their new words alone wait for the next beat. Anything else that changes publishes at once, with all text so far.
 */
export function createReaderSnapshot(
  sessionId: string,
  read: () => StructuredAgentSessionReadSnapshot,
  notify: () => void
) {
  let shown = read()
  /** The latest snapshot offered to the rows, so each is only offered what it has not seen. */
  let offered = shown
  let shownAt = -Infinity
  let beat: ReturnType<typeof setTimeout> | undefined
  const publish = (): void => {
    clearTimeout(beat)
    beat = undefined
    const next = read()
    offered = next
    if (next === shown) {
      return
    }
    shown = next
    shownAt = performance.now()
    notify()
  }
  return {
    get: () => shown,
    changed(): void {
      const next = read()
      if (next === offered) {
        return
      }
      const waiting = grownReplies(shown, next) !== null
      const grown = waiting ? grownReplies(offered, next) : null
      offered = next
      // Offered to every grown row before deciding, so none misses its words.
      const taken =
        grown !== null && grown.map((item) => rowsTakeText(sessionId, item)).every((took) => took)
      if (!taken) {
        publish()
        return
      }
      beat ??= setTimeout(publish, Math.max(0, shownAt + LIST_TEXT_BEAT_MS - performance.now()))
    },
    dispose: () => clearTimeout(beat)
  }
}
