// A bot's chat as its journal keeps it, entry by entry, for what a phone that asks for the presentation
// reads of it. Everything in it is made up.
import { testKnotportSessionId } from '../../../shared/agent-session/identity/knotport-session-address-test-fixture'
import type {
  AgentJournalItemBody,
  AgentJournalRenderItem
} from '../../../shared/agent-session/journal/agent-session-journal-types'
import type { AgentMessageSender } from '../../../shared/agent-session/journal/agent-session-message-source'
import type { AutomationRunMessage } from '../../../shared/automations/automation-run-message'
import type { BotAutomationFacts } from '../../../shared/bots/bot-automation-rows'
import type { BotItemNoteBy, BotItemNoteEntry } from '../../../shared/bots/bot-item-note'
import type { BotItemOwner } from '../../../shared/bots/bot-item-owner'
import { botItemEventId, type BotItemStatus } from '../../../shared/bots/bot-items'
import type { OrchestrationSessionWorker } from '../../../shared/orchestration-session-workers'
import { trackDispatchLinks } from '../../bots/bot-item-dispatch-link-refs'
import type { BotItemWriteRevisions } from '../../bots/bot-item-write-revisions'
import { BOT_ITEMS_OPS, callBotItemsOp, type BotItemsRemote } from '../../bots/bot-items-ops'
import type { BotItemsStore } from '../../bots/bot-items-store'

export const BOT = 'bot-harbor'
export const HOME = 'home-harbor'
export const MAP = { uid: 'item-map', number: 11, title: 'Harbor map' }
export const TIMES = { uid: 'item-times', number: 12, title: 'Ferry timetable' }
export const FARES = { uid: 'item-fares', number: 13, title: 'Ticket fares' }

export type Entry = { id: string; body: AgentJournalItemBody; agentId?: string }

export const says = (id: string, role: 'user' | 'assistant', text: string): Entry => ({
  id,
  body: { kind: 'message', role, blocks: [{ type: 'text', text }] }
})

const sender = (name: string): AgentMessageSender => ({
  party: {
    address: `chat_${name}`,
    terminalHandle: null,
    knotportSessionId: testKnotportSessionId(`session_${name}`)
  },
  name,
  agent: 'codex',
  relation: 'worker'
})

export const mail = (
  id: string,
  name: string,
  text: string,
  from: Partial<AgentMessageSender> = {}
): Entry => ({
  id,
  body: {
    kind: 'message',
    role: 'user',
    blocks: [{ type: 'text', text }],
    from: { kind: 'agent', senders: [{ ...sender(name), ...from }], orchestration: null }
  }
})

/** Mail of several at once, as a busy chat is given what came meanwhile. */
export const batch = (id: string, text: string, ...names: string[]): Entry => ({
  id,
  body: {
    kind: 'message',
    role: 'user',
    blocks: [{ type: 'text', text }],
    from: { kind: 'agent', senders: names.map(sender), orchestration: null }
  }
})

export const started = (id: string, name: string, task: string): Entry => ({
  id,
  body: { kind: 'agent-start', dispatchId: `dispatch_${name}`, task, worker: sender(name) }
})

export const note = (
  id: string,
  entries: BotItemNoteEntry[],
  by: BotItemNoteBy = 'bot',
  owner?: BotItemOwner
): Entry => ({
  id,
  body: { kind: 'bot-item-note', noteId: id, by, entries, ...(owner ? { owner } : {}) }
})

/** Which worker works on an item; the bot writes it right after the worker starts. */
export const linked = (id: string, name: string, item: typeof MAP): Entry =>
  note(id, [{ ...item, status: 'working', event: 'linked', refs: [`dispatch:dispatch_${name}`] }])

export const move = (item: typeof MAP, to: BotItemStatus, said?: string): BotItemNoteEntry => ({
  ...item,
  status: to,
  event: 'status',
  from: 'working',
  to,
  ...(said ? { note: said } : {})
})

export const asks = (item: typeof MAP, eventId: number, text: string): BotItemNoteEntry => ({
  ...item,
  status: 'needs_you',
  event: 'commented',
  text,
  question: { id: botItemEventId(eventId), text }
})

export const commented = (
  item: typeof MAP,
  text: string,
  status: BotItemStatus = 'working'
): BotItemNoteEntry => ({
  ...item,
  status,
  event: 'commented',
  text
})

export const step = (
  id: string,
  over: Partial<Extract<AgentJournalItemBody, { kind: 'tool-call' }>> = {}
): Entry => ({
  id,
  body: {
    kind: 'tool-call',
    name: 'Read',
    input: { file_path: 'notes/harbor.md' },
    callId: id,
    state: 'completed',
    ...over
  }
})

export const edits = (id: string): Entry =>
  step(id, {
    name: 'Edit',
    input: { file_path: 'notes/harbor.md', old_string: 'pier', new_string: 'quay' }
  })

const AUTOMATION: BotAutomationFacts = {
  id: 'automation-tide',
  name: 'Tide check',
  enabled: true,
  nextRunAt: 0,
  updatedAt: 0,
  dtstart: 0,
  rrule: 'FREQ=DAILY',
  workspaceId: null
}
const RUN: AutomationRunMessage = {
  runId: 'run-tide',
  automation: AUTOMATION,
  trigger: 'scheduled',
  instructionsLength: 20
}

export const runs = (id: string): Entry => ({
  id,
  body: {
    kind: 'message',
    role: 'user',
    blocks: [{ type: 'text', text: 'Look at tide tables.' }],
    origin: 'automation-run',
    automationRun: RUN
  }
})
export const notRun = (id: string): Entry => ({
  id,
  body: {
    kind: 'automation-run-not-started',
    run: { ...RUN, runId: 'run-tide-2' },
    actsFor: [{ kind: 'owner' }],
    error: 'The chat was closed at /Users/someone/private.',
    text: 'Look at tide tables.',
    at: 1
  }
})
export const saved = (id: string): Entry => ({
  id,
  body: { kind: 'automation-saved', change: 'created', automation: AUTOMATION }
})
export const toolAdded = (id: string): Entry => ({
  id,
  body: {
    kind: 'tool-added',
    botId: BOT,
    tool: { name: 'Charts', detail: 'https://charts.invalid/private', remote: true },
    addedAt: 1
  }
})

type Turn = Partial<Extract<AgentJournalItemBody, { kind: 'turn' }>>

/** What opened a turn, its record, then what it did. Without an opener the agent began by itself. */
export function turn(
  id: string,
  [opener, ...rest]: readonly [Entry | null, ...Entry[]],
  end: Turn = {}
): AgentJournalRenderItem[] {
  const record: Entry = {
    id,
    body: {
      kind: 'turn',
      turnId: id,
      state: 'completed',
      outcome: 'success',
      userItemId: opener?.id ?? id,
      startedAt: 1_000,
      completedAt: 5_000,
      ...end
    }
  }
  return [...(opener ? [opener] : []), record, ...rest].map((entry) => ({
    itemId: entry.id,
    body: entry.body,
    ...(entry.agentId ? { agentId: entry.agentId } : {}),
    revision: 1,
    sequence: 0,
    observedAt: 0,
    turnScope:
      entry === opener ? { kind: 'thread' as const } : { kind: 'turn' as const, turnItemId: id }
  }))
}

/** Entries of no turn, as the host writes its cards. */
export const beside = (...entries: Entry[]): AgentJournalRenderItem[] =>
  entries.map(({ id, body }) => ({
    itemId: id,
    body,
    revision: 1,
    sequence: 0,
    observedAt: 0,
    turnScope: { kind: 'thread' }
  }))

/** The entries in this order, the first at `from` in the journal. */
export const journal = (
  from: number,
  ...parts: readonly (readonly AgentJournalRenderItem[])[]
): AgentJournalRenderItem[] =>
  parts.flat().map((item, index) => ({
    ...item,
    sequence: from + index,
    observedAt: 1_800_000_000_000 + (from + index) * 1_000
  }))

export const worker = (
  name: string,
  extra: Partial<OrchestrationSessionWorker> = {}
): OrchestrationSessionWorker => ({
  dispatchId: `dispatch_${name}`,
  taskId: `task_${name}`,
  runId: 'run',
  title: name,
  agent: 'codex',
  state: 'working',
  liveness: 'live',
  host: 'local',
  worktreeId: null,
  address: `chat_${name}`,
  paneKey: null,
  chatSessionId: `session_${name}`,
  startedAt: 0,
  settledAt: null,
  ...extra
})

const AT = 1_800_000_000_000

/** An item of the bot's asking these questions; the ask's event number. */
export function asksInStore(
  store: BotItemsStore,
  item: typeof MAP,
  questions: readonly string[],
  actsForAccounts?: string[],
  ownerBotId = BOT
): number {
  const actor = { kind: 'bot', botId: ownerBotId, chatId: HOME } as const
  if (!store.get(item.uid)) {
    store.add(
      {
        uid: item.uid,
        ownerBotId,
        chatId: HOME,
        source: { kind: 'home', title: null },
        title: item.title,
        status: 'planned',
        links: [],
        ...(actsForAccounts ? { actsForAccounts } : {})
      },
      actor,
      AT
    )
  }
  const ask = { questions: questions.map((prompt) => ({ prompt, options: [] })) }
  store.set(item.uid, { status: 'needs_you', ask }, actor, AT)
  return store.get(item.uid)!.questionEvent!
}

export const answers = (
  store: BotItemsStore,
  item: typeof MAP,
  ask: number,
  text: string,
  skipped: number[] = []
): void => {
  store.ownerComment(item.uid, text, { kind: 'owner' }, [], AT, undefined, ask, false, [], skipped)
}

/** The items as the runtime reaches them: every call takes a while, and writes are counted. */
export const itemsAsReached = (
  store: () => BotItemsStore,
  writes: BotItemWriteRevisions
): BotItemsRemote =>
  trackDispatchLinks((around) => {
    const calls = BOT_ITEMS_OPS.map((op) => [
      op,
      (...args: unknown[]) => around(op, async () => callBotItemsOp(store(), op, args), args)
    ])
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: every op is there, each answered by the store's own method of that name.
    return Object.fromEntries(calls) as BotItemsRemote
  }, writes).remote
