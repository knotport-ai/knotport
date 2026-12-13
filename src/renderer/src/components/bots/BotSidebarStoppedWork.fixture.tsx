// Synthetic data: a bot's open items whose work ended (a usage limit, a start failure, workers that all
// stopped) beside one whose worker still runs, so only the last one spins.
import { defineFixture } from '../../component-fixtures/component-fixture'
import { stubBots } from '../../component-fixtures/fixture-bots'
import { botHostTarget } from '@/lib/bot-hosts'
import { getStructuredAgentSessionStatusFeed } from '@/runtime/native-chat/status/structured-agent-session-status-feed'
import type { AgentSessionStatusSummary } from '../../../../shared/agent-session/agent-session-wire'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat, BotChatTreeWorker } from '../../../../shared/bots/bot-chat-tree'
import type { ChatTaskState } from '../../../../shared/bots/bot-chat-tasks'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { ConfirmationDialogProvider } from '../dismiss/confirmation/confirmation-dialog'
import { BotAvatar } from './BotAvatar'
import { BotSidebarChats } from './BotSidebarChats'
import { pruneBotSidebarPaging } from './bot-sidebar-paging'
import { pruneBotSidebarOlderChats } from './use-bot-sidebar-older-chats'

const NOW = Date.now()
const DAY = 24 * 60 * 60_000

const HELPER: Bot = {
  id: 'helper',
  name: 'Helper',
  hostId: 'local',
  folder: 'helper',
  folderWorkspaceId: 'fw-helper',
  agent: 'codex',
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: 'helper-home',
  sidebarOrder: 0,
  createdAt: 1,
  updatedAt: 1
}

const LIMITED: BotChatTreeWorker = {
  key: 'w-limited',
  title: 'keychain-prompt-source',
  state: 'running',
  idle: true,
  startedAt: NOW - 3 * 60 * 60_000,
  agent: 'antigravity',
  dispatchId: 'd-limited',
  sessionId: 's-limited'
}
const RUNNING: BotChatTreeWorker = {
  key: 'w-running',
  title: 'webhook-retry-fix',
  state: 'running',
  startedAt: NOW - 4 * 60_000,
  agent: 'claude',
  dispatchId: 'd-running'
}
const MEETING_STOPPED: BotChatTreeWorker = {
  key: 'w-meeting',
  title: 'meeting-capture',
  state: 'done',
  stopped: true,
  startedAt: NOW - 6 * 60 * 60_000,
  settledAt: NOW - 5 * 60 * 60_000,
  agent: 'claude',
  dispatchId: 'd-meeting'
}
const CRASH_A: BotChatTreeWorker = {
  key: 'w-crash-a',
  title: 'startup-crash-trace',
  state: 'done',
  stopped: true,
  startedAt: NOW - 4 * 60 * 60_000,
  settledAt: NOW - 3 * 60 * 60_000,
  agent: 'antigravity',
  dispatchId: 'd-crash-a'
}
const CRASH_B: BotChatTreeWorker = {
  key: 'w-crash-b',
  title: 'startup-crash-verify',
  state: 'done',
  startedAt: NOW - 2 * 60 * 60_000,
  settledAt: NOW - 60 * 60_000,
  agent: 'codex',
  dispatchId: 'd-crash-b'
}

function chat(
  overrides: Partial<BotChatTreeChat> & Pick<BotChatTreeChat, 'chatId' | 'title'>
): BotChatTreeChat {
  return {
    origin: 'side',
    live: 'idle',
    lastActiveAt: NOW - 60_000,
    unread: false,
    closed: false,
    tab: true,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0,
    ...overrides
  }
}

function working(workers: readonly BotChatTreeWorker[]): ChatTaskState {
  return {
    kind: 'working',
    with: workers
      .filter((worker) => worker.state === 'running' && !worker.idle)
      .map((worker) => ({ kind: 'worker' as const, key: worker.key, title: worker.title }))
  }
}

const CHATS: BotChatTreeChat[] = [
  chat({
    chatId: 'helper-home',
    title: 'Home Chat',
    origin: 'home',
    running: [LIMITED, RUNNING],
    runningTotal: 2,
    tasks: [
      {
        uid: 'i-keychain',
        number: 181,
        title: 'Find the source of the Keychain prompt',
        state: working([LIMITED]),
        workerKeys: [LIMITED.key]
      },
      {
        uid: 'i-webhook',
        number: 182,
        title: 'Ship the webhook retry fix',
        state: working([RUNNING]),
        workerKeys: [RUNNING.key]
      }
    ]
  }),
  chat({
    chatId: 'chat-meeting',
    title: 'Live meeting advice',
    finished: [MEETING_STOPPED],
    finishedTotal: 1,
    tasks: [
      {
        uid: 'i-meeting',
        number: 171,
        title: 'Let the bot listen to meetings live',
        state: working([MEETING_STOPPED]),
        workerKeys: [MEETING_STOPPED.key]
      }
    ]
  }),
  chat({
    chatId: 'chat-crash',
    title: 'Startup crash',
    finished: [CRASH_B, CRASH_A],
    finishedTotal: 2,
    tasks: [
      {
        uid: 'i-crash',
        number: 177,
        title: 'Trace and fix the startup crash',
        state: working([CRASH_A, CRASH_B]),
        workerKeys: [CRASH_A.key, CRASH_B.key]
      }
    ]
  })
]

const TREE = {
  chats: CHATS,
  workspaceChats: {},
  groups: [],
  loadMore: () => {},
  state: 'ready' as const,
  refreshFailed: false,
  landed: true,
  changeUnread: false,
  retry: () => {}
}

function summary(
  fields: Partial<AgentSessionStatusSummary> &
    Pick<AgentSessionStatusSummary, 'sessionId' | 'agent'>
): AgentSessionStatusSummary {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: rows read only these fields.
  return {
    workspaceId: 'fw-helper',
    status: 'idle',
    latestPrompt: '',
    updatedAt: NOW,
    ...fields
  } as AgentSessionStatusSummary
}

/** The host's status feed: Home's last turn was stopped, the meeting chat's Claude failed to start,
 *  and the Keychain worker rests on Antigravity's usage limit. */
function stubStatusFeed(): void {
  const feed = getStructuredAgentSessionStatusFeed(botHostTarget(LOCAL_EXECUTION_HOST_ID))
  const snapshot = new Map(
    [
      summary({ sessionId: 'helper-home', agent: 'codex', turnOutcome: 'cancellation' }),
      summary({ sessionId: 'chat-crash', agent: 'codex', turnOutcome: 'success' }),
      summary({
        sessionId: 'chat-meeting',
        agent: 'claude',
        turnOutcome: 'failure',
        turnFailureKind: 'providerStartFailed'
      }),
      summary({
        sessionId: 's-limited',
        agent: 'antigravity',
        turnOutcome: 'failure',
        turnFailureKind: 'usageLimitReached',
        usageLimitContinue: {
          turnItemId: 'cut-limited',
          resetsAt: NOW + 4 * DAY,
          state: 'off'
        }
      })
    ].map((entry) => [entry.sessionId, entry])
  )
  Object.assign(feed, {
    activate: () => () => {},
    getSnapshot: () => snapshot,
    subscribe: () => () => {}
  })
}

async function press(frame: HTMLElement, label: string): Promise<void> {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const button = [...frame.ownerDocument.querySelectorAll('button')].find(
      (each) => each.getAttribute('aria-label') === label
    )
    if (button) {
      button.click()
      await new Promise((resolve) => setTimeout(resolve, 100))
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`No "${label}" button`)
}

const endedWorkFixture = {
  width: 300,
  setup: () => {
    pruneBotSidebarPaging(new Set())
    pruneBotSidebarOlderChats(new Set())
    stubBots([HELPER])
    stubStatusFeed()
  },
  render: () => (
    <ConfirmationDialogProvider>
      <div className="flex flex-col gap-1 bg-sidebar px-2 py-2.5 text-sidebar-foreground">
        <div className="flex h-7 items-center gap-2 px-1 text-xs font-semibold text-foreground">
          <BotAvatar bot={HELPER} className="size-4.5" />
          <span className="truncate">{HELPER.name}</span>
        </div>
        <div className="ml-4 flex flex-col gap-1">
          <BotSidebarChats
            bot={HELPER}
            tree={TREE}
            workspaces={[]}
            allWorkspaces={[]}
            lineageChildrenByParentIdentity={new Map()}
            activeLine={undefined}
            steps={{}}
            onStep={() => {}}
            showOlder={false}
            onToggleOlder={() => {}}
            onOpen={() => {}}
          />
        </div>
      </div>
    </ConfirmationDialogProvider>
  ),
  interact: async (frame) => {
    for (const title of [
      'Find the source of the Keychain prompt',
      'Let the bot listen to meetings live',
      'Trace and fix the startup crash'
    ]) {
      await press(frame, `Unfold ${title}`)
    }
  }
}

export const endedWork = defineFixture(endedWorkFixture)

/** At the sidebar's default width. */
export const endedWorkNarrow = defineFixture({ ...endedWorkFixture, width: 232 })
