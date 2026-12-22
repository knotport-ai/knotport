// A bot's Home Chat where decision cards sit among chat text and one-line rows, so their type can
// be checked against both: a reply, a tidy-up line, a handoff, then a settled and an open decision and
// an open delivery. Hover an open card for its Dismiss.
import { defineFixture } from '../../../component-fixtures/component-fixture'
import { botItemAskText, botItemQuestionView } from '../../../../../shared/bots/bot-item-ask'
import { botItemDeliveryAsk } from '../../../../../shared/bots/bot-item-delivery'
import type { BotItem } from '../../../../../shared/bots/bot-items'
import type { BotItemNoteEntry } from '../../../../../shared/bots/bot-item-note'
import {
  BOT_REQUEST_CARD_PRESENTATION,
  botRequestCardText,
  type BotRequestCard
} from '../../../../../shared/bots/bot-request-card'
import {
  TIDY_UP_NOTE_PRESENTATION,
  tidyUpNoteText,
  type BotTidyUpNote
} from '../../../../../shared/bot-memory/views'
import type {
  NativeChatMessage,
  NativeChatTextBlock
} from '../../../../../shared/native-chat/native-chat-types'
import { folderWorkspaceKey } from '../../../../../shared/workspace/identity/workspace-scope'
import { NativeChatMessageList } from '../NativeChatMessageList'
import type { NativeChatLiveSession } from '../session/terminal/read/native-chat-live-session-contract'
import { NativeChatVisualOwnerContext } from '../media/visuals/native-chat-visual-owner'
import {
  NATIVE_CHAT_APPEARANCE_ROOT_CLASS,
  nativeChatAppearanceStyle
} from '../appearance/native-chat-appearance-style'
import { NativeChatToolRunWindowProvider } from '../tools/runs/native-chat-tool-run-window-context'
import { useNativeChatFind } from '../viewport/find/use-native-chat-find'
import type { NativeChatComposerHandle } from '../composer/native-chat-composer-types'
import type { NativeChatMessageListHandle } from '../messages/actions/use-native-chat-reveal-latest'
import { useRef } from 'react'
import {
  FIXTURE_AT,
  fixtureParam,
  fixtureTeammate,
  installFixtureTeammates
} from '../native-chat-timeline-fixture-data'

const home = fixtureTeammate('pip', 'Pip')
const develop = fixtureTeammate('develop', 'Develop')
const WORKSPACE_ID = folderWorkspaceKey(home.folderWorkspaceId)
const SESSION = home.chatSessionId ?? 'chat-pip'
const owner = { target: { kind: 'local' as const }, sessionId: SESSION, worktreeId: WORKSPACE_ID }

function botItem(number: number, fields: Partial<BotItem>): BotItem {
  return {
    uid: `item-${number}`,
    number,
    owner: { botId: home.id, name: home.name },
    title: `Item ${number}`,
    description: null,
    doneMeans: null,
    status: 'working',
    chat: { id: SESSION, kind: 'home', title: 'Home Chat' },
    madeBy: null,
    question: null,
    closeNote: null,
    wait: null,
    links: [],
    version: 1,
    lastEventId: 'e1',
    othersLastEventId: 'e1',
    snoozedUntil: null,
    lastActivityAt: FIXTURE_AT,
    createdAt: FIXTURE_AT,
    updatedAt: FIXTURE_AT,
    closedAt: null,
    ...fields
  }
}

const LAYOUT_QUESTION = 'Keep the compact toolbar layout for chat toolbar A?'
const PUSH_QUESTION = 'Approve one normal push of the chat toolbar A changes and open a PR?'

const settled = botItem(82, {
  title: 'Chat toolbar A layout',
  status: 'done',
  closeNote: 'Kept the compact layout; screenshots are in the item.',
  closedAt: FIXTURE_AT
})
const open = botItem(83, {
  title: 'Push chat toolbar A for review',
  status: 'needs_you',
  question: {
    eventId: 'e83',
    intent: 'decision',
    text: PUSH_QUESTION,
    gist: 'Opening a PR needs a new branch pushed first. Your AGENTS.md asks for approval before each push. Only the changes.patch above is pushed.'
  }
})
const DELIVERY_ASK = botItemDeliveryAsk('Toolbar A is ready: the compact layout, with its tests.')
const delivered = botItem(84, {
  title: 'Deliver chat toolbar A',
  status: 'needs_you',
  question: botItemQuestionView('e84', {
    ask: DELIVERY_ASK,
    text: botItemAskText(DELIVERY_ASK),
    revision: { rev: 2, maturity: 'pr-open' }
  })
})
const ITEMS = new Map([settled, open, delivered].map((item) => [item.uid, item]))

let clock = 0
const at = (): number => FIXTURE_AT + (clock += 1) * 30_000

function row(id: string, role: NativeChatMessage['role'], text: string): NativeChatMessage {
  return { id, role, source: 'transcript', timestamp: at(), blocks: [{ type: 'text', text }] }
}

function notice(id: string, block: Omit<NativeChatTextBlock, 'type'>): NativeChatMessage {
  return { ...row(id, 'system', block.text), blocks: [{ type: 'text', ...block }] }
}

function tidyUp(id: string, note: BotTidyUpNote): NativeChatMessage {
  return notice(id, {
    text: tidyUpNoteText(note),
    presentation: TIDY_UP_NOTE_PRESENTATION,
    tidyUp: note
  })
}

function handoff(id: string, card: BotRequestCard): NativeChatMessage {
  return notice(id, {
    text: botRequestCardText(card),
    presentation: BOT_REQUEST_CARD_PRESENTATION,
    botRequest: card
  })
}

function ask(id: string, item: BotItem, question: string): NativeChatMessage {
  const entry = { uid: item.uid, number: item.number, title: item.title }
  const entries: BotItemNoteEntry[] = [
    {
      ...entry,
      status: 'working',
      event: 'commented',
      text: question,
      question: { id, text: question }
    },
    { ...entry, status: 'needs_you', event: 'status', from: 'working', to: 'needs_you' }
  ]
  return { ...row(id, 'system', ''), blocks: [], botItemNote: { noteId: id, by: 'bot', entries } }
}

function messages(): NativeChatMessage[] {
  clock = 0
  return [
    row('you-1', 'user', 'Can you get chat toolbar A ready for review today?'),
    row(
      'pip-1',
      'assistant',
      'On it. I checked the toolbar against main, kept the compact layout you picked, and handed the branch check to Develop. One decision is left before I open the PR.'
    ),
    tidyUp('tidy-1', { botId: home.id, changes: 5 }),
    handoff('handoff-1', {
      toBotId: develop.id,
      toBotName: develop.name,
      purpose: 'handoff',
      subject: 'Pick up chat toolbar A and check main against the local commits',
      messageId: 'mail-handoff'
    }),
    ask('e82', settled, LAYOUT_QUESTION),
    ask('e83', open, PUSH_QUESTION),
    ask('e84', delivered, botItemAskText(DELIVERY_ASK))
  ]
}

function setup(): void {
  installFixtureTeammates([home, develop], {
    'bots.items.owner.show': (params) => {
      const item = ITEMS.get(fixtureParam(params, 'item'))
      return item ? { item, events: [] } : null
    },
    'bots.request.outcome': () => ({ outcome: null, answer: null, mailIds: [] })
  })
}

function HomeChat(): React.JSX.Element {
  const root = useRef<HTMLDivElement>(null)
  const composer = useRef<NativeChatComposerHandle>(null)
  const list = useRef<NativeChatMessageListHandle>(null)
  const find = useNativeChatFind(true, root, composer, list)
  const session: NativeChatLiveSession = {
    agent: 'claude',
    sessionId: SESSION,
    status: 'ready',
    readPhase: 'ready',
    hasMore: false,
    loadingEarlier: false,
    olderHistoryGeneration: 0,
    loadEarlier: async () => 'applied',
    messages: messages()
  }
  const theme = document.documentElement.classList.contains('dark') ? 'dark' : 'light'
  return (
    <NativeChatVisualOwnerContext.Provider value={owner}>
      <NativeChatToolRunWindowProvider find={find} isVisible>
        <div
          ref={root}
          className={`${NATIVE_CHAT_APPEARANCE_ROOT_CLASS} flex h-[520px] flex-col bg-chat-pane`}
          style={nativeChatAppearanceStyle({ theme })}
        >
          <NativeChatMessageList
            ref={list}
            session={session}
            isWorking={false}
            expandSignal={false}
          />
        </div>
      </NativeChatToolRunWindowProvider>
    </NativeChatVisualOwnerContext.Provider>
  )
}

const STORE = { workspaceSessionReady: true, activeWorktreeId: WORKSPACE_ID }

export const homeChat = defineFixture({
  width: 720,
  store: STORE,
  setup,
  render: () => <HomeChat />
})

export const homeChatNarrow = defineFixture({
  width: 380,
  store: STORE,
  setup,
  render: () => <HomeChat />
})
