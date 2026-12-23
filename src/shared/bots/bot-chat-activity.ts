// What a bot's chat is doing and with whom, one state per line. The host picks it, so the sidebar, an
// open chat's title row and the phone read the same answer.
import type { BotChatTranslate, BotChatTreeChat, BotChatTreeWorker } from './bot-chat-tree'

/** Someone a chat works with, as its line shows them. A worker goes by its row's key in the chat. */
export type ChatCounterpart =
  | { kind: 'worker'; key: string; title: string; agent?: string }
  | { kind: 'bot'; botId: string; name: string }
  | { kind: 'person'; accountId: string; name: string }

export type ChatBotCounterpart = Extract<ChatCounterpart, { kind: 'bot' }>

/** What a chat is doing: the first of these that holds, in this order. */
export type ChatActivity =
  | { kind: 'waiting-on-you'; count: number }
  /** `on`: its newest In progress item, else a working worker's note; null while it only replies. */
  | { kind: 'working'; on: string | null; with: ChatCounterpart[] }
  /** Questions and tasks it sent other bots that have no outcome yet. */
  | { kind: 'handed'; to: ChatBotCounterpart[]; questions: number; tasks: number }
  | { kind: 'talking'; with: ChatCounterpart[] }
  | { kind: 'idle' }

/** A group the bot is a member of, with what it does across the group's rooms. */
export type BotChatTreeGroup = {
  groupId: string
  name: string
  /** Its newest turn in any of the rooms; 0 before its first. */
  lastActiveAt: number
  /** Its own turn: waiting on the owner in a room, else replying in one, else idle. */
  live: BotChatTreeChat['live']
  activity: ChatActivity
  workingWorkspaces?: { id: string; hostId?: string }[]
}

/** A question or task a chat sent another bot, still open. */
export type ChatAsk = {
  to: ChatBotCounterpart
  purpose: 'question' | 'handoff'
  /** The asker's own item it is about, never the item the other bot made for it. */
  item?: string
}

/** What a chat's activity is picked from, on its host. */
export type ChatActivityFacts = {
  live: BotChatTreeChat['live']
  workers: readonly BotChatTreeWorker[]
  /** Its open items waiting on the owner. */
  itemsWaiting: number
  /** Its newest In progress item's title. */
  workingOn: string | null
  asks: readonly ChatAsk[]
  /** Who else is in it: the teammate it acts for, or a room's other members. */
  present: readonly ChatCounterpart[]
  /** A group room: its own turn answers the others there, so it reads as talking with them. */
  room?: true
}

/** A worker still in conversation with its chat: working, or waiting on the chat's answer. */
function workerTalks(worker: BotChatTreeWorker): boolean {
  return worker.state === 'asking-bot' || (worker.state === 'running' && !worker.idle)
}

function workerCounterpart(worker: BotChatTreeWorker): ChatCounterpart {
  return {
    kind: 'worker',
    key: worker.key,
    title: worker.title,
    ...(worker.agent ? { agent: worker.agent } : {})
  }
}

export function pickChatActivity(facts: ChatActivityFacts): ChatActivity {
  const waiting =
    facts.itemsWaiting +
    (facts.live === 'needs-you' ? 1 : 0) +
    facts.workers.filter((worker) => worker.state === 'needs-you').length
  if (waiting > 0) {
    return { kind: 'waiting-on-you', count: waiting }
  }
  const talking = facts.workers.filter(workerTalks)
  const workers = talking.map(workerCounterpart)
  const asked = [...new Map(facts.asks.map((ask) => [ask.to.botId, ask.to])).values()]
  const replying = facts.live === 'replying'
  if (facts.workingOn !== null || (replying && !facts.room)) {
    return {
      kind: 'working',
      on: facts.workingOn ?? talking.find((worker) => worker.progressNote)?.progressNote ?? null,
      with: [...workers, ...asked, ...facts.present]
    }
  }
  if (asked.length > 0) {
    const questions = facts.asks.filter((ask) => ask.purpose === 'question').length
    return { kind: 'handed', to: asked, questions, tasks: facts.asks.length - questions }
  }
  if (workers.length > 0 || replying) {
    return { kind: 'talking', with: [...workers, ...facts.present] }
  }
  return { kind: 'idle' }
}

/** Workers by count, then bots and people by name: '2 workers, Lin'. */
function counterpartsText(t: BotChatTranslate, counterparts: readonly ChatCounterpart[]): string {
  const workers = counterparts.filter((counterpart) => counterpart.kind === 'worker').length
  return [
    workers === 1
      ? t('bots.activity.workerOne', '1 worker')
      : workers > 1
        ? t('bots.activity.workerMany', '{{count}} workers', { count: workers })
        : null,
    ...counterparts.flatMap((counterpart) =>
      counterpart.kind === 'worker' ? [] : [counterpart.name]
    )
  ]
    .filter(Boolean)
    .join(', ')
}

function handedText(
  t: BotChatTranslate,
  { to, questions, tasks }: Extract<ChatActivity, { kind: 'handed' }>
): string {
  const names = to.map((bot) => bot.name).join(', ')
  if (tasks === 0) {
    return questions === 1
      ? t('bots.activity.handedQuestionOne', 'Handed 1 question to {{names}}', { names })
      : t('bots.activity.handedQuestionMany', 'Handed {{count}} questions to {{names}}', {
          count: questions,
          names
        })
  }
  if (questions === 0) {
    return tasks === 1
      ? t('bots.activity.handedTaskOne', 'Handed 1 task to {{names}}', { names })
      : t('bots.activity.handedTaskMany', 'Handed {{count}} tasks to {{names}}', {
          count: tasks,
          names
        })
  }
  return t('bots.activity.handedMany', 'Handed {{count}} requests to {{names}}', {
    count: questions + tasks,
    names
  })
}

/** The line in the reader's language: 'Waiting on you: 1 question', 'Talking with 2 workers'. */
export function chatActivityText(t: BotChatTranslate, activity: ChatActivity): string {
  switch (activity.kind) {
    case 'waiting-on-you':
      return activity.count === 1
        ? t('bots.activity.waitingOne', 'Waiting on you: 1 question')
        : t('bots.activity.waitingMany', 'Waiting on you: {{count}} questions', {
            count: activity.count
          })
    case 'working':
      return activity.on === null
        ? t('bots.chats.replying', 'Replying…')
        : t('bots.activity.workingOn', 'Working on {{work}}', { work: activity.on })
    case 'handed':
      return handedText(t, activity)
    case 'talking':
      return t('bots.activity.talkingWith', 'Talking with {{who}}', {
        who: counterpartsText(t, activity.with)
      })
    case 'idle':
      return t('bots.activity.idle', 'Idle')
  }
}

/** Whom the line's faces show: everyone it names. */
export function chatActivityCounterparts(activity: ChatActivity): readonly ChatCounterpart[] {
  switch (activity.kind) {
    case 'working':
    case 'talking':
      return activity.with
    case 'handed':
      return activity.to
    case 'waiting-on-you':
    case 'idle':
      return []
  }
}

/** The groups a bot lists under its chats: those it is doing something in. Groups lists every group. */
export function busyBotGroups(groups: readonly BotChatTreeGroup[]): BotChatTreeGroup[] {
  return groups.filter((group) => group.activity.kind !== 'idle')
}
