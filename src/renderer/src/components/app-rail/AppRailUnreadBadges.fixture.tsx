import { useEffect } from 'react'
import { AppWorkspaceShell } from '@/app-shell/AppWorkspaceShell'
import { useAppChromeLayout } from '@/app-shell/chrome/use-app-chrome-layout'
import { StageContext } from '@/app-shell/stage/stage-context'
import { useSpatialBudget } from '@/app-shell/stage/use-spatial-budget'
import { MessageUnreadSync } from '@/attention/unread/MessageUnreadSync'
import { ActivityUnreadProjectionHost } from '@/components/activity/inbox/ActivityUnreadProjectionHost'
import { invalidateSharedTaskRequests } from '@/components/bots/items/shared-task-requests-store'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { useFloatingWorkspacePanel } from '@/components/floating-terminal/workspace/use-floating-workspace-panel'
import { LinkRoutingPreferenceDialogProvider } from '@/components/link-actions/link-routing-preference-dialog'
import { resetChatClientStoreForTest } from '@/components/people/chat-client-store'
import { createBenchChatApi } from '@/components/people/conversation-transcript-memory-bench-api'
import {
  BENCH_ME_ID,
  buildBenchDataset
} from '@/components/people/conversation-transcript-memory-bench-data'
import { StatusBar } from '@/components/status-bar/StatusBar'
import { defineFixture } from '@/component-fixtures/component-fixture'
import { stubBots } from '@/component-fixtures/fixture-bots'
import { FixtureNearby, nearbySnapshot } from '@/component-fixtures/fixture-nearby'
import { FixturePeople, readySnapshot } from '@/component-fixtures/fixture-people'
import { useAppStore } from '@/store'
import type { WriteApprovalRequest } from '../../../../shared/context-adapters/types'

const directLines = [
  'I updated the release notes and linked the checklist.',
  'Thanks. I will review the last two changes today.',
  'The support team has the updated rollout schedule.',
  'I will post the decision in Release planning this afternoon.'
]

function prepareScenario() {
  const [data] = buildBenchDataset(directLines.length, 1)
  if (!data) {
    throw new Error('Fixture conversations could not be created.')
  }
  data.contact = { ...data.contact, name: 'Maya Chen', handle: '@mayachen' }
  data.groupConversation.title = 'Release planning'
  data.directMessages = data.directMessages.map((message, index) => ({
    ...message,
    body: directLines[index]!,
    senderKind: 'person',
    senderBotId: null,
    kind: 'text',
    metadata: undefined
  }))
  data.directConversation.lastMessage = data.directMessages.at(-1) ?? null
  const { api, pushLiveMessage, setAgentRuns } = createBenchChatApi([data])
  resetChatClientStoreForTest()
  Reflect.set(window.api, 'chat', api)
  useAppStore.getState().openContactChat({ accountId: BENCH_ME_ID, personId: data.contact.id })

  const approval: WriteApprovalRequest = {
    id: 'release-update-approval',
    botId: 'release-assistant',
    connectorId: 'linear',
    action: 'Update issue',
    payload: {},
    summary: 'Approve publishing the release checklist to Linear',
    status: 'pending',
    createdAt: Date.now()
  }
  const sharedRequests: { tasks: []; approvals: WriteApprovalRequest[] } = {
    tasks: [],
    approvals: []
  }
  stubBots([], undefined, { results: { 'bots.items.owner.sharedRequests': sharedRequests } })

  const showMention = (): void => {
    const readSequence = data.groupConversation.readSequence
    pushLiveMessage('group', 0, {
      body: '@Ava Moss could you review the release checklist?',
      state: 'sent',
      mentions: [{ kind: 'person', accountId: BENCH_ME_ID, label: 'Ava Moss' }]
    })
    data.groupConversation = { ...data.groupConversation, readSequence, unreadCount: 1 }
    setAgentRuns(data.groupConversation.id, [])
  }
  const readGroup = (): void => {
    // Publish the receipt from the same synthetic chat bridge that delivered the message.
    data.groupConversation = {
      ...data.groupConversation,
      readSequence: data.groupConversation.latestSequence,
      unreadCount: 0
    }
    setAgentRuns(data.groupConversation.id, [])
  }
  const setApproval = (pending: boolean): void => {
    sharedRequests.approvals = pending ? [approval] : []
    invalidateSharedTaskRequests()
  }
  return {
    people: { ...readySnapshot([data.contact]), accountId: BENCH_ME_ID },
    actions: {
      'fixture:receive-group-mention': showMention,
      'fixture:read-group': readGroup,
      'fixture:request-approval': () => setApproval(true),
      'fixture:resolve-approval': () => setApproval(false)
    }
  }
}

function BadgeFixtureShell({
  scenario
}: {
  scenario: ReturnType<typeof prepareScenario>
}): React.JSX.Element {
  const layout = useAppChromeLayout()
  const stage = useSpatialBudget(layout)
  const floatingWorkspace = useFloatingWorkspacePanel()
  useEffect(() => {
    const actions = Object.entries(scenario.actions)
    for (const [event, handler] of actions) {
      window.addEventListener(event, handler)
    }
    return () => {
      for (const [event, handler] of actions) {
        window.removeEventListener(event, handler)
      }
    }
  }, [scenario])
  return (
    <div className="app-layout fixed inset-0">
      <FixturePeople snapshot={scenario.people}>
        <FixtureNearby snapshot={nearbySnapshot()}>
          <ConfirmationDialogProvider>
            <LinkRoutingPreferenceDialogProvider>
              <StageContext value={stage}>
                <MessageUnreadSync />
                <ActivityUnreadProjectionHost />
                <AppWorkspaceShell layout={layout} floatingWorkspace={floatingWorkspace} />
                <StatusBar floatingTerminalOpen={floatingWorkspace.open} />
              </StageContext>
            </LinkRoutingPreferenceDialogProvider>
          </ConfirmationDialogProvider>
        </FixtureNearby>
      </FixturePeople>
    </div>
  )
}

let scenario: ReturnType<typeof prepareScenario>
export const chatWithRail = defineFixture({
  width: 1120,
  store: { sidebarOpen: true, sidebarWidth: 232, workspaceSessionReady: true },
  setup: () => {
    scenario = prepareScenario()
  },
  render: () => <BadgeFixtureShell scenario={scenario} />
})
