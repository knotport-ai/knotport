// A People 1:1 chat (its header, transcript and composer) scrolled to its end with the holiday
// decorations on: the snowbank rests on the composer card's bottom rim inside the card, and the
// snowfall and switch sit under it, so the transcript reaches the composer exactly as with no
// decorations. A second shot opens the `@` bot list, which sits right above the card with nothing
// holiday-related near it. A third fixture shows a bot chat's real composer, with its full control
// row (attach, permissions, model, context usage, dictation and send), over its context row
// (machine, checkout and branch): the switch sits at the row's far left and the snow falls behind
// the row's text. The messages, bots, session options and context usage are synthetic.
import { useRef } from 'react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store/index'
import type { Repo } from '../../../../../../shared/repository/repo-types'
import type { Worktree } from '../../../../../../shared/worktree/types'
import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { FIXTURE_NOW, fixtureContacts } from '../../../../component-fixtures/fixture-people'
import { AccountIdSchema } from '../../../../../../shared/conversations/people'
import {
  ClientMessageIdSchema,
  ConversationIdSchema,
  ServerMessageIdSchema,
  type MessageView
} from '../../../../../../shared/conversations/chat-view'
import type { ConversationDelegationsState } from '../../../conversations/use-conversation-delegations'
import { DirectChatBotMentionPopover } from '../../../people/DirectChatBotMentionBar'
import { ContactChatTranscriptScroll } from '../../../people/ContactChatTranscriptScroll'
import { ContactChatComposer, ContactChatHeader } from '../../../people/ContactChatHeader'
import { NativeChatDock, NativeChatDockTranscript } from '../../pane/dock/NativeChatDock'
import type { NativeChatComposerInput } from '../editor/native-chat-composer-input'
import type { NativeChatStructuredComposerTransport } from '../submit/native-chat-structured-composer-transport'
import type { SessionOptionDescriptor } from '../../../../../../shared/native-chat/input/native-chat-session-options'
import { NativeChatComposer } from '../NativeChatComposer'

const ME = AccountIdSchema.parse('acct_c7ac0007bc5341eb8a4fa2e4430b6aec')
const PEER = fixtureContacts(1)[0]!
const CONV_ID = ConversationIdSchema.parse('0193a600-1122-7000-8abc-0011223344aa')

function message(seq: number, mine: boolean, minutesAgo: number, body: string): MessageView {
  const hex = seq.toString(16).padStart(3, '0')
  return {
    clientId: ClientMessageIdSchema.parse(`550e8400-e29b-41d4-a716-446655440${hex}`),
    serverId: ServerMessageIdSchema.parse(`0193a601-2200-7000-9001-aabbccdde${hex}`),
    conversationId: CONV_ID,
    serverSeq: seq,
    senderId: mine ? ME : PEER.id,
    body,
    createdAt: new Date(FIXTURE_NOW - minutesAgo * 60_000).toISOString(),
    state: 'read',
    failureReason: null
  }
}

const MESSAGES: MessageView[] = [
  message(1, false, 40, 'Can you send me the link to the deployment notes?'),
  message(2, true, 30, 'Sure, one moment.'),
  message(
    3,
    true,
    20,
    'The iOS app needs its own repository, but the runtime pieces we deploy privately have to stay in the runtime. Write that up in detail please.'
  ),
  message(
    4,
    false,
    2,
    'https://github.com/example-org/example-runtime/blob/main/docs/deployment/private-runtime-notes.md'
  )
]

const EMPTY_DELEGATIONS: ConversationDelegationsState = {
  delegations: [],
  byOriginMessageId: new Map(),
  byId: new Map(),
  busyId: null,
  actions: {
    onAccept: async () => {},
    onAskBack: async () => {},
    onAnswer: async () => {},
    onComplete: async () => {},
    onDecline: async () => {},
    onWithdraw: async () => {}
  },
  createDelegation: async () => null,
  refresh: async () => {}
}

const BOT = {
  id: 'bot_remember_anything',
  name: 'Remember anything',
  hostId: 'local' as const,
  folder: 'remember',
  folderWorkspaceId: 'fw-remember',
  agent: 'claude' as const,
  avatar: null,
  paused: false,
  notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
  members: [],
  slack: null,
  linear: null,
  github: null,
  chatSessionId: null,
  createdAt: 1,
  updatedAt: 1
}

const noop = (): void => {}

function MentionList(): React.JSX.Element {
  return (
    <DirectChatBotMentionPopover
      candidates={[BOT, { ...BOT, id: 'bot_code_review', name: 'Code reviewer' }].map((bot) => ({
        botId: bot.id,
        name: bot.name,
        isOwn: true,
        inChat: false,
        ownerName: null,
        localBot: bot
      }))}
      selectedIndex={0}
      onHoverIndex={noop}
      onSelect={noop}
    />
  )
}

function BottomDecorationsChat({ mentionOpen = false }: { mentionOpen?: boolean }) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickToBottomRef = useRef(true)
  const inputRef = useRef<NativeChatComposerInput | null>(null)
  return (
    <TooltipProvider>
      <div className="native-chat-appearance relative flex h-[520px] flex-col bg-chat-pane text-chat-foreground">
        <ContactChatHeader person={PEER} light={false} peerUnavailable={false} />
        <NativeChatDockTranscript>
          <ContactChatTranscriptScroll
            scrollRef={scrollRef}
            stickToBottomRef={stickToBottomRef}
            hasMore={false}
            loadingEarlier={false}
            messages={MESSAGES}
            activeRuns={[]}
            conversation={null}
            ownBots={[]}
            accountId={ME}
            person={PEER}
            delegations={EMPTY_DELEGATIONS}
            mentionHints={[]}
            onLoadEarlier={noop}
            onRetry={noop}
            onDiscard={noop}
            onReply={noop}
          />
        </NativeChatDockTranscript>
        <NativeChatDock>
          <ContactChatComposer
            inputRef={inputRef}
            initialValue={mentionOpen ? '@' : ''}
            accountId={ME}
            person={PEER}
            peerUnavailable={false}
            canSend={mentionOpen}
            statusHint={null}
            hintId="holiday-fixture-hint"
            composerPopover={mentionOpen ? <MentionList /> : null}
            onOpenImagePicker={noop}
            onClearReply={noop}
            onChange={noop}
            onKeyDownCapture={noop}
            onSubmit={noop}
            onMention={noop}
          />
        </NativeChatDock>
      </div>
    </TooltipProvider>
  )
}

function scrollToEnd(frame: HTMLElement): void {
  const scroller = frame.querySelector<HTMLElement>('[data-native-chat-scroll]')
  if (scroller) {
    scroller.scrollTop = scroller.scrollHeight
  }
}

// Keeps the theme the frame seeded; turns the decorations on whatever the date.
function enableHolidayDecorations(): void {
  useAppStore.setState(({ settings }) => ({
    settings: settings && { ...settings, holidayDecorations: 'on' }
  }))
}

export const peopleChatAtEnd = defineFixture({
  width: 820,
  setup: enableHolidayDecorations,
  render: () => <BottomDecorationsChat />,
  interact: scrollToEnd
})

export const peopleChatMentionOpen = defineFixture({
  width: 820,
  setup: enableHolidayDecorations,
  render: () => <BottomDecorationsChat mentionOpen />,
  interact: scrollToEnd
})

const BOT_REPO: Repo = {
  id: 'holiday-preview',
  path: '/preview/knotport',
  displayName: 'knotport',
  badgeColor: '',
  addedAt: 1,
  kind: 'git',
  executionHostId: 'local'
}
const BOT_WORKTREE: Worktree = {
  id: `${BOT_REPO.id}::${BOT_REPO.path}`,
  repoId: BOT_REPO.id,
  hostId: 'local',
  instanceId: 'holiday-preview-instance',
  path: BOT_REPO.path,
  displayName: 'knotport',
  branch: 'christmas-composer',
  head: 'a1b2c3d4e5f6',
  isBare: false,
  isMainWorktree: true,
  comment: '',
  linkedIssue: null,
  linkedPR: null,
  linkedLinearIssue: null,
  isArchived: false,
  isUnread: false,
  isPinned: false,
  sortOrder: 0,
  lastActivityAt: 1
}

// The options a live bot chat reports: its permission mode (the shield beside Attach) and model.
const BOT_OPTIONS: SessionOptionDescriptor[] = [
  {
    id: 'permissionMode',
    label: 'Permissions',
    category: 'mode',
    transport: 'agent-session',
    valueSource: 'applied',
    settable: true,
    kind: {
      type: 'select',
      currentValue: 'auto',
      settingsAgent: 'claude',
      choices: [
        { value: 'ask', label: 'Ask for approval' },
        { value: 'accept-edits', label: 'Accept edits' },
        { value: 'auto', label: 'Approve for me' },
        { value: 'full-access', label: 'Full access' }
      ]
    }
  },
  {
    id: 'model',
    label: 'Model',
    category: 'model',
    transport: 'agent-session',
    valueSource: 'applied',
    settable: true,
    kind: {
      type: 'select',
      currentValue: 'opus',
      choices: [{ value: 'opus', label: 'Opus 5.5' }]
    }
  }
]

const BOT_TRANSPORT: NativeChatStructuredComposerTransport = {
  capturePresentation: () => () => true,
  send: () => true,
  dispatchCommand: async () => ({ handled: false, accepted: false, error: null }),
  optionsSurface: {
    getSnapshot: () => BOT_OPTIONS,
    subscribe: () => noop,
    setOption: async () => ({ snapshot: BOT_OPTIONS }),
    invokeAction: async () => ({ snapshot: BOT_OPTIONS })
  },
  optionSnapshot: BOT_OPTIONS,
  contextUsage: {
    usedTokens: 48_000,
    windowTokens: 200_000,
    percentage: 24,
    estimated: false,
    categories: []
  },
  onError: noop,
  runtime: 'local',
  sessionId: 'holiday-preview-session',
  worktreeId: BOT_WORKTREE.id,
  runtimeEnvironmentId: null
}

export const botComposerContextRow = defineFixture({
  width: 820,
  store: {
    repos: [BOT_REPO],
    worktreesByRepo: { [BOT_REPO.id]: [BOT_WORKTREE] },
    unifiedTabsByWorktree: {
      [BOT_WORKTREE.id]: [
        {
          id: 'holiday-preview-tab',
          entityId: 'holiday-preview-session',
          contentType: 'agent-session',
          agentSessionAgent: 'claude',
          worktreeId: BOT_WORKTREE.id,
          groupId: 'preview',
          executionHostId: 'local',
          label: 'Chat',
          customLabel: null,
          color: null,
          sortOrder: 0,
          createdAt: 1
        }
      ]
    }
  },
  setup: () => {
    useAppStore.setState(({ settings }) => ({
      settings: settings && { ...settings, holidayDecorations: 'on', machineName: 'Studio Mac' }
    }))
  },
  // Saves the settings once, as the app does at start, so the context row reads its machine name.
  interact: () =>
    useAppStore.getState().updateSettings({ holidayDecorations: 'on', machineName: 'Studio Mac' }),
  render: () => (
    <div className="native-chat-appearance flex h-[220px] flex-col bg-chat-pane text-chat-foreground">
      <div className="min-h-0 flex-1" />
      <NativeChatComposer
        terminalTabId="holiday-preview-tab"
        paneKey="holiday-preview"
        targetPtyId={null}
        agent="claude"
        structuredTransport={BOT_TRANSPORT}
      />
    </div>
  )
})
