import { useAppStore } from '@/store'
import { TitlebarMainStrip } from '@/app-shell/chrome/TitlebarMainStrip'
import { useAppChromeLayout } from '@/app-shell/chrome/use-app-chrome-layout'
import { ConfirmationDialogProvider } from '../dismiss/confirmation/confirmation-dialog'
import Sidebar from '../sidebar'
import { FixtureNearby, nearbySnapshot } from '../../component-fixtures/fixture-nearby'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { FixturePeople, readySnapshot } from '../../component-fixtures/fixture-people'
import { bot } from '../../component-fixtures/fixture-people-sidebar'
import { stubBots } from '../../component-fixtures/fixture-bots'
import UnifiedGroupChatPage from '../bots/UnifiedGroupChatPage'
import ContactChatPage from './ContactChatPage'
import { resetChatClientStoreForTest } from './chat-client-store'
import { createBenchChatApi } from './conversation-transcript-memory-bench-api'
import {
  BENCH_BOT_ID,
  BENCH_ME_ID,
  buildBenchDataset
} from './conversation-transcript-memory-bench-data'

const assistant = bot(BENCH_BOT_ID, 'Robin', 0)
const sampleMessages = [
  'I found the latest release notes.',
  'The rollout window is confirmed for Thursday.',
  'Where did we land on the smoke test?',
  'The upload and restore checks passed.'
]
const reply = 'The release checklist is ready for your review.'

function ConversationPage({ group }: { group: boolean }): React.JSX.Element {
  const layout = useAppChromeLayout()
  return (
    <div className="flex h-[560px] bg-background">
      <FixtureNearby snapshot={nearbySnapshot()}>
        <Sidebar />
      </FixtureNearby>
      <main className="flex min-w-0 flex-1 flex-col">
        <div className="titlebar">
          <TitlebarMainStrip layout={layout} />
        </div>
        {group ? <UnifiedGroupChatPage /> : <ContactChatPage />}
      </main>
    </div>
  )
}

function conversationFixture(kind: 'direct' | 'group') {
  const group = kind === 'group'
  const count = new URLSearchParams(window.location.search).has('long') ? 190 : 4
  const data = buildBenchDataset(count, 1)[0]!
  const { contact, directMessages, groupMessages, directConversation, groupConversation } = data
  const conversationId = group ? groupConversation.id : directConversation.id
  const trigger = (group ? groupMessages : directMessages).at(-1)!
  contact.name = 'Maya Chen'
  contact.handle = '@mayachen'
  groupConversation.title = 'Release planning'
  for (const member of groupConversation.members) {
    if (member.kind === 'person' && member.accountId === contact.id) {
      member.displayName = contact.name
    }
  }
  for (const member of [
    ...(directConversation.botMembers ?? []),
    ...groupConversation.botMembers
  ]) {
    member.displayName = assistant.name
  }
  for (const row of [...directMessages, ...groupMessages]) {
    row.senderKind = 'person'
    row.senderBotId = null
    row.kind = 'text'
    delete row.metadata
    row.body =
      row.serverSeq === count
        ? '@Robin Can you summarize what is ready for review?'
        : sampleMessages[(row.serverSeq ?? 0) % sampleMessages.length]!
  }
  const snapshot = { ...readySnapshot([contact]), accountId: BENCH_ME_ID }
  return defineFixture({
    width: 960,
    store: { sidebarOpen: true, sidebarWidth: 240 },
    setup: () => {
      resetChatClientStoreForTest()
      stubBots([assistant])
      const { api, pushLiveMessage, setAgentRuns } = createBenchChatApi([data])
      Reflect.set(window.api, 'chat', api)
      const store = useAppStore.getState()
      if (group) {
        store.openGroupChat({ accountId: BENCH_ME_ID, conversationId: groupConversation.id })
      } else {
        store.openContactChat({ accountId: BENCH_ME_ID, personId: contact.id })
      }
      Object.assign(window, {
        startFixtureBotReply: () =>
          setAgentRuns(conversationId, [
            {
              conversationId,
              runId: 'fixture-local-reply',
              botId: BENCH_BOT_ID,
              ownerAccountId: BENCH_ME_ID,
              state: 'working',
              startedAt: Date.now(),
              stepLabel: 'Checking the release checklist',
              triggerMessageId: trigger.serverId
            }
          ]),
        finishFixtureBotReply: () =>
          pushLiveMessage(kind, 0, {
            body: reply,
            senderId: BENCH_ME_ID,
            senderKind: 'bot',
            senderBotId: BENCH_BOT_ID,
            kind: 'bot_reply',
            state: 'local',
            serverId: null,
            serverSeq: null,
            metadata: { answers_client_message_id: trigger.clientId }
          })
      })
    },
    render: () => (
      <ConfirmationDialogProvider>
        <FixturePeople snapshot={snapshot}>
          <ConversationPage group={group} />
        </FixturePeople>
      </ConfirmationDialogProvider>
    )
  })
}

export const direct = conversationFixture('direct')
export const group = conversationFixture('group')
