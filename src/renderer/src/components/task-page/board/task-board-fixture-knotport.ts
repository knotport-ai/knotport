// Synthetic Knotport cards (bot items and a standalone worker) for the board's component fixture.
import type { Bot } from '../../../../../shared/bot-types'
import type { BotItem, BotItemLinkView } from '../../../../../shared/bots/bot-items'
import type { TaskBoardColumnId } from '../../../../../shared/work-items/task-board-status'
import { fixtureCos } from '../../../component-fixtures/fixture-bot-panel'
import { knotportItemBoardItem, knotportWorkerBoardItem } from './task-board-items'
import type { TaskBoardCard, TaskBoardColumns } from './use-task-board-columns'
import { checks, COLUMNS, MIN, NOW } from './task-board-fixture-cards'

const bot = (id: string, name: string): Bot => ({
  ...fixtureCos,
  id,
  name,
  chatSessionId: `chat-${id}`
})
const ATLAS = bot('bot-atlas', 'Atlas')
const SCRIBE = bot('bot-scribe', 'Scribe')
const RELAY = bot('bot-relay', 'Relay')
const SAGE = bot('bot-sage', 'Sage')

function botItem(
  owner: Bot,
  number: number,
  title: string,
  status: BotItem['status'],
  extra: Partial<BotItem> = {}
): BotItem {
  return {
    uid: `${owner.id}-${number}`,
    number,
    owner: { botId: owner.id, name: owner.name },
    title,
    description: null,
    doneMeans: null,
    status,
    chat: { id: owner.chatSessionId ?? 'chat', kind: 'home', title: null },
    madeBy: null,
    question: null,
    closeNote: null,
    wait: null,
    links: [],
    version: 1,
    lastEventId: 'e1',
    othersLastEventId: 'e1',
    snoozedUntil: null,
    lastActivityAt: NOW - 20 * MIN,
    createdAt: NOW - 120 * MIN,
    updatedAt: NOW - 20 * MIN,
    closedAt: status === 'done' || status === 'canceled' ? NOW - 300 * MIN : null,
    ...extra
  }
}

const liveWorker = (agent: string): BotItemLinkView => ({
  kind: 'dispatch',
  ref: `ctx_${agent}`,
  latest: null,
  title: null,
  state: 'working',
  agent,
  host: null,
  startedAt: NOW - 18 * MIN,
  settledAt: null,
  report: null,
  pr: null
})

function kcard(
  column: TaskBoardColumnId,
  owner: Bot,
  item: BotItem,
  extra: Partial<TaskBoardCard> = {}
): TaskBoardCard {
  return {
    item: knotportItemBoardItem(owner, item),
    column,
    workspace: null,
    agent: item.links.some((link) => link.kind === 'dispatch' && link.state === 'working')
      ? 'working'
      : null,
    viewerReviewRequested: false,
    linkedPr: null,
    ...extra
  }
}

const question = (intent: 'decision' | 'verify'): BotItem['question'] => ({
  eventId: 'e2',
  text: '',
  gist: '',
  intent
})

const WORKER_CARD: TaskBoardCard = {
  item: knotportWorkerBoardItem({
    paneKey: 'pane-1',
    dispatchId: 'ctx_research',
    title: 'Survey how other apps name their sync services',
    agentLabel: 'codex',
    dispatchStatus: 'dispatched',
    agentState: 'working',
    worktreeId: null,
    updatedAt: NOW - 4 * MIN
  }),
  column: 'in-progress',
  workspace: null,
  agent: 'working',
  viewerReviewRequested: false,
  linkedPr: null
}

export const KNOTPORT_COLUMNS: TaskBoardColumns = {
  todo: [
    kcard(
      'todo',
      ATLAS,
      botItem(ATLAS, 21, 'Research: compare vector stores for long-term memory recall', 'planned')
    ),
    COLUMNS.todo[0],
    kcard(
      'todo',
      SCRIBE,
      botItem(SCRIBE, 7, 'Collect feedback from last week’s beta survey', 'planned')
    )
  ],
  'in-progress': [
    kcard(
      'in-progress',
      SCRIBE,
      botItem(SCRIBE, 14, 'Draft the 0.42 release notes from merged PRs', 'working', {
        links: [liveWorker('codex')]
      })
    ),
    kcard(
      'in-progress',
      RELAY,
      botItem(RELAY, 9, 'Re-run the nightly import after the vendor fixes their API', 'waiting', {
        wait: { text: 'Vendor reply', at: NOW - 120 * MIN }
      })
    ),
    WORKER_CARD,
    COLUMNS['in-progress'][0]
  ],
  'needs-you': [
    kcard(
      'needs-you',
      ATLAS,
      botItem(ATLAS, 19, 'Pick a name for the sync service', 'needs_you', {
        question: question('decision')
      })
    ),
    kcard(
      'needs-you',
      SAGE,
      botItem(SAGE, 4, 'Check the staging migration before it reaches production', 'needs_you', {
        question: question('verify')
      })
    )
  ],
  'in-review': [
    kcard('in-review', RELAY, botItem(RELAY, 15, 'Fix the flaky sidebar drag test', 'waiting'), {
      linkedPr: {
        ref: 'example/desktop#4352',
        url: '',
        state: 'open',
        checksSummary: checks('success', 9, 9),
        checksWord: null
      }
    }),
    COLUMNS['in-review'][0]
  ],
  done: [
    kcard('done', SCRIBE, botItem(SCRIBE, 8, 'Summarize last week’s crash reports', 'done')),
    kcard('done', ATLAS, botItem(ATLAS, 5, 'Evaluate the old search index', 'canceled'))
  ]
}
