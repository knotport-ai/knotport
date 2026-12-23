// What a bot chat holds open besides its own turn: a row per open item of the chat, the questions and
// tasks the owner's other bots sent it, and who is on the other side when the chat is a negotiation.
import {
  botChatTreeWorkerIsWorking,
  chatWaitingCount,
  type BotChatTranslate,
  type BotChatTreeChat,
  type BotChatTreeWorker
} from './bot-chat-tree'
import type { ChatAsk, ChatBotCounterpart, ChatCounterpart } from './bot-chat-activity'
import type { ChatTaskHandoffLinks } from './bot-chat-task-handoff'
import {
  botItemOwnerActionGroupName,
  groupByBotItemOwnerAction,
  type BotItemOwnerActionGroup,
  type BotItemOwnerActionKind
} from './bot-item-owner-action'
import { botItemStatusName } from './bot-item-status-name'
import {
  botItemWaitReason,
  groupByBotItemWait,
  type BotItemWaitGroup,
  type BotItemWaitWake
} from './bot-item-wait-reason'

/** An open item of a chat in sight (not snoozed; Planned ones wait their turn), as its row shows it. */
export type ChatTask = {
  uid: string
  mailEvent?: number
  ownerEvent?: number
  number: number
  title: string
  state: ChatTaskState
  /** Its workers' row keys in the chat, by its Dispatch links and their follow-ups: they list under it. */
  workerKeys: string[]
} & ChatTaskHandoffLinks

export type ChatTaskState =
  /** `questions`: the lines its ask waits on, at least one. `intent` and `prompt` name the concrete
   *  verification check or decision question when known; absent from older hosts or empty asks.
   *  `delivery`: the ask hands a result over for the owner's acceptance. */
  | {
      kind: 'needs-you'
      questions: number
      askId?: string
      openLines?: number[]
      intent?: BotItemOwnerActionKind
      prompt?: string
      delivery?: true
    }
  /** `with`: its workers still running, and the bots it asked about it. */
  | { kind: 'working'; with: ChatCounterpart[] }
  /** `on`: what it waits on, as its wait was set. */
  | { kind: 'waiting'; on: string | null; wakes?: readonly BotItemWaitWake[] }

/** A question or task another of the owner's bots sent the chat, with no outcome yet and no item. */
export type ChatRequest = {
  messageId: string
  canRoute?: boolean
  from: ChatBotCounterpart
  purpose: 'question' | 'handoff'
  subject: string
}

/** Who is on a negotiation's other side: an outside thread's people, or a person the bot acts for.
 *  A contact's agent joins as an arm of its own, naming the person it acts for. */
export type NegotiationParty =
  | { kind: 'thread'; origin: 'slack' | 'linear' | 'github'; place: string | null }
  | { kind: 'person'; name: string; accountId?: string }

/** An open item as the host reads it for its chat's row. */
export type ChatTaskItem = Omit<ChatTask, 'state' | 'workerKeys'> & {
  status: 'needs_you' | 'working' | 'waiting'
  questions: number
  askId?: string
  openLines?: number[]
  ownerActionIntent?: BotItemOwnerActionKind
  ownerActionPrompt?: string
  ownerActionDelivery?: true
  waitText: string | null
  waitWakes?: readonly BotItemWaitWake[]
  dispatchRefs: readonly string[]
}

const TASK_ORDER: Record<ChatTaskItem['status'], number> = { needs_you: 0, working: 1, waiting: 2 }

/** A chat's task rows from its open items (newest activity first): Needs you, then In progress, then
 *  Waiting. A worker lists under the first item whose Dispatch it is or follows up on. */
export function chatTasksOf(input: {
  items: readonly ChatTaskItem[]
  workers: readonly BotChatTreeWorker[]
  /** A Dispatch with the ones it follows up on. */
  lineage: (dispatchId: string) => readonly string[]
  asks: readonly ChatAsk[]
}): ChatTask[] {
  const claimed = new Set<string>()
  return input.items
    .toSorted((a, b) => TASK_ORDER[a.status] - TASK_ORDER[b.status])
    .map((item): ChatTask => {
      const refs = new Set(item.dispatchRefs)
      const workers = input.workers.filter(
        (worker) =>
          !claimed.has(worker.key) &&
          worker.dispatchId !== undefined &&
          input.lineage(worker.dispatchId).some((id) => refs.has(id))
      )
      workers.forEach((worker) => claimed.add(worker.key))
      return {
        uid: item.uid,
        ...(item.mailEvent ? { mailEvent: item.mailEvent } : {}),
        ...(item.ownerEvent ? { ownerEvent: item.ownerEvent } : {}),
        number: item.number,
        title: item.title,
        state: taskState(item, workers, input.asks),
        workerKeys: workers.map((worker) => worker.key)
      }
    })
}

function taskState(
  item: ChatTaskItem,
  workers: readonly BotChatTreeWorker[],
  asks: readonly ChatAsk[]
): ChatTaskState {
  if (item.status === 'needs_you') {
    return {
      kind: 'needs-you',
      questions: Math.max(1, item.questions),
      ...(item.askId ? { askId: item.askId, openLines: item.openLines } : {}),
      ...(item.ownerActionIntent ? { intent: item.ownerActionIntent } : {}),
      ...(item.ownerActionPrompt ? { prompt: item.ownerActionPrompt } : {}),
      ...(item.ownerActionDelivery ? { delivery: true as const } : {})
    }
  }
  if (item.status === 'waiting') {
    return {
      kind: 'waiting',
      on: item.waitText,
      ...(item.waitWakes?.length ? { wakes: item.waitWakes } : {})
    }
  }
  const running = workers.filter(
    (worker) => worker.state === 'asking-bot' || (worker.state === 'running' && !worker.idle)
  )
  const asked = asks.flatMap((ask) => (ask.item === item.uid ? [ask.to] : []))
  return {
    kind: 'working',
    with: [
      ...running.map((worker): ChatCounterpart => ({
        kind: 'worker',
        key: worker.key,
        title: worker.title,
        ...(worker.agent ? { agent: worker.agent } : {})
      })),
      ...new Map(asked.map((bot) => [bot.botId, bot])).values()
    ]
  }
}

export function chatLiveNeedsYouCount(chat: BotChatTreeChat): number {
  return Number(chat.live === 'needs-you') + chatWaitingCount(chat)
}

/** A chat's line while it has task rows. Running counts workers no task holds. */
export type ChatTaskCounts = { needsYou: number; working: number; waiting: number; running: number }

/** A chat's workers still working that none of its tasks holds: what its Running count counts. */
export function chatUnheldRunningWorkers(chat: BotChatTreeChat): BotChatTreeWorker[] {
  const held = new Set((chat.tasks ?? []).flatMap((task) => task.workerKeys))
  return chat.running.filter(
    (worker) => !held.has(worker.key) && botChatTreeWorkerIsWorking(worker)
  )
}

export function chatTaskCounts(chat: BotChatTreeChat): ChatTaskCounts | null {
  const tasks = chat.tasks ?? []
  if (tasks.length === 0) {
    return null
  }
  const count = (kind: ChatTaskState['kind']) =>
    tasks.filter((task) => task.state.kind === kind).length
  return {
    needsYou: count('needs-you') + chatLiveNeedsYouCount(chat),
    working: count('working'),
    waiting: count('waiting'),
    running: chatUnheldRunningWorkers(chat).length
  }
}

/** '1 needs you · 2 working · 2 waiting'; a zero count drops out. */
export function chatTaskCountsText(t: BotChatTranslate, counts: ChatTaskCounts): string {
  return chatTaskCountSegments(t, counts)
    .map((segment) => segment.label)
    .join(' · ')
}

export type ChatTaskCountKind = 'needs-you' | 'working' | 'running' | 'waiting'

export type ChatTaskCountSegment = {
  kind: ChatTaskCountKind
  count: number
  label: string
}

/** Non-zero task count segments in priority order: needs you, working/running, then waiting. */
export function chatTaskCountSegments(
  t: BotChatTranslate,
  counts: ChatTaskCounts
): ChatTaskCountSegment[] {
  const segments: ChatTaskCountSegment[] = []
  if (counts.needsYou > 0) {
    segments.push({
      kind: 'needs-you',
      count: counts.needsYou,
      label: t('bots.chats.needsYouCount', '{{count}} needs you', { count: counts.needsYou })
    })
  }
  if (counts.working > 0) {
    segments.push({
      kind: 'working',
      count: counts.working,
      label: t('bots.activity.workingCount', '{{count}} working', { count: counts.working })
    })
  }
  if (counts.running > 0) {
    segments.push({
      kind: 'running',
      count: counts.running,
      label: t('bots.chats.runningCount', '{{count}} running', { count: counts.running })
    })
  }
  if (counts.waiting > 0) {
    segments.push({
      kind: 'waiting',
      count: counts.waiting,
      label: t('bots.activity.waitingCount', '{{count}} waiting', { count: counts.waiting })
    })
  }
  return segments
}

/** A chat's tasks grouped by owner action or wait reason, in the chat's order within each. */
export type ChatTaskSection<View> = {
  id: BotItemOwnerActionGroup | 'working' | 'waiting'
  waitGroup?: BotItemWaitGroup
  views: View[]
}

/** An all-working chat keeps its rows under a single cap. */
export function chatTaskSections<View>(
  views: readonly View[],
  taskOf: (view: View) => ChatTask
): { headed: boolean; sections: ChatTaskSection<View>[] } {
  const needsYou = views.filter((view) => taskOf(view).state.kind === 'needs-you')
  const working = views.filter((view) => taskOf(view).state.kind === 'working')
  const waiting = groupByBotItemWait(
    views.flatMap((view) => {
      const state = taskOf(view).state
      return state.kind === 'waiting' ? [{ view, state }] : []
    }),
    ({ state }) => botItemWaitReason(state.on, state.wakes)
  )
  const grouped = groupByBotItemOwnerAction(needsYou, (view) => {
    const state = taskOf(view).state
    return state.kind === 'needs-you' ? (state.intent ?? null) : null
  })
  return {
    headed: needsYou.length > 0 || waiting.length > 0,
    sections: [
      ...grouped.map(({ group, rows }) => ({ id: group, views: rows })),
      ...(working.length > 0 ? [{ id: 'working' as const, views: working }] : []),
      ...waiting.map(({ group, rows }) => ({
        id: 'waiting' as const,
        waitGroup: group,
        views: rows.map(({ view }) => view)
      }))
    ]
  }
}

export function chatTaskSectionName(
  t: BotChatTranslate,
  id: ChatTaskSection<unknown>['id']
): string {
  return id === 'working' || id === 'waiting'
    ? botItemStatusName(id, t)
    : botItemOwnerActionGroupName(id, t)
}

/** A task row's short state: the check or question it waits on (its section names which), '3 workers',
 *  'Waiting: Jira removal'. */
export function chatTaskStateText(t: BotChatTranslate, state: ChatTaskState): string {
  switch (state.kind) {
    case 'needs-you': {
      if (state.intent) {
        return state.prompt ?? ''
      }
      return (
        state.prompt ||
        t('bots.activity.taskNeedsYou', 'Needs you: {{count}} questions', {
          count: state.questions,
          defaultValue_one: 'Needs you: {{count}} question'
        })
      )
    }
    case 'working': {
      // Its workers by count; the bots it asked show as faces, by name only without workers.
      const workers = state.with.filter((counterpart) => counterpart.kind === 'worker').length
      const bots = state.with.flatMap((counterpart) =>
        counterpart.kind === 'worker' ? [] : [counterpart.name]
      )
      return workers > 0
        ? t('bots.activity.taskWorkers', '{{count}} workers', {
            count: workers,
            defaultValue_one: '{{count}} worker'
          })
        : bots.length > 0
          ? t('bots.activity.taskAsked', 'Asked {{names}}', { names: bots.join(', ') })
          : t('bots.activity.taskWorking', 'In progress')
    }
    case 'waiting':
      return state.on
        ? t('bots.activity.taskWaitingOn', 'Waiting: {{on}}', { on: state.on })
        : t('bots.activity.taskWaiting', 'Waiting')
  }
}

/** Where a negotiation stands: on the owner, on the bot's reply, or answered. */
export type NegotiationStand = 'waiting-on-you' | 'replying' | 'answered'

export function negotiationStand(chat: BotChatTreeChat): NegotiationStand {
  const waits =
    chat.live === 'needs-you' ||
    chat.running.some((worker) => worker.state === 'needs-you') ||
    (chat.tasks ?? []).some((task) => task.state.kind === 'needs-you')
  return waits ? 'waiting-on-you' : chat.live === 'replying' ? 'replying' : 'answered'
}

export function negotiationStandText(t: BotChatTranslate, stand: NegotiationStand): string {
  switch (stand) {
    case 'waiting-on-you':
      return t('bots.negotiations.waitingOnYou', 'Waiting on you')
    case 'replying':
      return t('bots.chats.replying', 'Replying…')
    case 'answered':
      return t('bots.negotiations.answered', 'Answered')
  }
}
