import type React from 'react'
import { afterEach, beforeEach, vi } from 'vitest'
import { useAppStore } from '@/store/index'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { publishBots } from '@/lib/bot-catalog-snapshot'
import { setLocalRuntimeCapabilitiesForTests } from '@/runtime/hosts/capabilities/local-runtime-capabilities'
import { runtimeCompatibilityChecks } from '@/runtime/rpc/compatibility/runtime-compatibility-cache'
import { teammateViewOwner } from '../../../../shared/workspace/identity/teammate-view-owner-name'
import type { TabBarItem } from '../tab-bar/model/tab-bar-item-model'
import type { Bot } from '../../../../shared/bot-types'
import type { BotChatTreeChat } from '../../../../shared/bots/bot-chat-tree'
import { STRUCTURED_AGENT_SESSION_REVEAL_RUNTIME_CAPABILITY } from '../../../../shared/agent-session/capabilities/structured-agent-session-surface-capabilities'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import {
  MIN_COMPATIBLE_RUNTIME_CLIENT_VERSION,
  RUNTIME_PROTOCOL_VERSION
} from '../../../../shared/remote-runtime/protocol/protocol-version'
import { createGlobalSettingsFixture } from '../../../../shared/settings/global-settings-test-fixture'
import { personWorkspaceKey } from '../../../../shared/workspace/identity/person-workspace-key'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import type { Tab } from '../../../../shared/workspace-layout/tab-groups/tab-types'
import { offerTeamSharing } from '@/runtime/hosts/shared-bot-hosts/team-sharing-offered.test-fixture'
export const FOLDER_ID = 'home-1'
export const HOME = folderWorkspaceKey(FOLDER_ID)
export const AGENT_ID = 'agent-1'
export const MATE_ACCOUNT_ID = 'acct-mate'
export const MATE = { accountId: MATE_ACCOUNT_ID, name: 'Maya' }
export const VIEW = personWorkspaceKey({
  folderWorkspaceId: FOLDER_ID,
  botId: AGENT_ID,
  accountId: MATE_ACCOUNT_ID
})
export const VIEW_ENV_ID = teammateViewOwner(VIEW)
export const OWNER_HOME_SESSION = 'owner-home-session'
export const MATE_HOME_SESSION = 'mate-home-session'
export const MATE_SIDE_SESSION = 'mate-side-session'
export const OWNER_SIDE_SESSION = 'owner-side-session'

export const EMPTY_PICKER_INVENTORY: [] = []

export const VIEW_ENV_STATUS = {
  runtimeId: 'rt-view-1',
  rendererGraphEpoch: 'epoch-1',
  graphStatus: 'ready',
  authoritativeWindowId: null,
  liveTabCount: 1,
  liveLeafCount: 1,
  runtimeProtocolVersion: RUNTIME_PROTOCOL_VERSION,
  minCompatibleRuntimeClientVersion: MIN_COMPATIBLE_RUNTIME_CLIENT_VERSION,
  capabilities: [STRUCTURED_AGENT_SESSION_REVEAL_RUNTIME_CAPABILITY],
  appVersion: '1.0.0',
  protocolVersion: RUNTIME_PROTOCOL_VERSION,
  minCompatibleMobileVersion: MIN_COMPATIBLE_RUNTIME_CLIENT_VERSION
}

export function makeAgent(overrides: Partial<Bot> = {}): Bot {
  return {
    id: AGENT_ID,
    name: 'Atlas',
    hostId: LOCAL_EXECUTION_HOST_ID,
    folder: 'atlas',
    folderWorkspaceId: FOLDER_ID,
    agent: 'claude',
    avatar: null,
    paused: false,
    notifications: { needsPermission: true, taskComplete: true, couldNotFinish: true },
    members: [],
    shares: [
      {
        kind: 'account',
        shareId: 'share-1',
        accountId: MATE_ACCOUNT_ID,
        name: 'Maya',
        email: 'maya@example.com',
        addedAt: 1,
        homeSessionId: MATE_HOME_SESSION
      }
    ],
    slack: null,
    linear: null,
    github: null,
    chatSessionId: OWNER_HOME_SESSION,
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  }
}

type ChatTab = Tab & { contentType: 'agent-session' }

export function makeChatTab(
  worktreeId: string,
  sessionId: string,
  overrides: Partial<ChatTab> = {}
): ChatTab {
  return {
    id: `structured-agent-session-${sessionId}`,
    entityId: sessionId,
    groupId: `group-${worktreeId}`,
    worktreeId,
    contentType: 'agent-session',
    label: sessionId,
    customLabel: null,
    color: null,
    sortOrder: 0,
    createdAt: 1,
    executionHostId: LOCAL_EXECUTION_HOST_ID,
    agentSessionAgent: 'claude',
    ...overrides
  }
}

export function makeChatTreeRow(overrides: Partial<BotChatTreeChat> = {}): BotChatTreeChat {
  return {
    chatId: MATE_SIDE_SESSION,
    title: 'Side chat',
    origin: 'side',
    live: 'idle',
    lastActiveAt: 100,
    unread: false,
    closed: false,
    running: [],
    runningTotal: 0,
    finished: [],
    finishedTotal: 0,
    failedTotal: 0,
    ...overrides
  }
}

export function toTabBarItem(tab: Tab): TabBarItem {
  if (tab.contentType !== 'agent-session') {
    throw new Error(`Expected agent-session tab, got ${tab.contentType}`)
  }
  return {
    type: 'agent-session',
    id: tab.id,
    unifiedTabId: tab.id,
    isPinned: tab.isPinned === true,
    data: { ...tab, contentType: 'agent-session' }
  }
}

export function withProviders({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <TooltipProvider>
      <ConfirmationDialogProvider>{children}</ConfirmationDialogProvider>
    </TooltipProvider>
  )
}

export function seedOwnerHomeInStore(): void {
  useAppStore.setState(useAppStore.getInitialState(), true)
  const ownerHomeTab = makeChatTab(HOME, OWNER_HOME_SESSION, { isPinned: true })
  const ownerSideTab = makeChatTab(HOME, OWNER_SIDE_SESSION)
  useAppStore.setState({
    workspaceSessionReady: true,
    activeView: 'terminal',
    activeWorktreeId: HOME,
    activeWorkspaceKey: HOME,
    activeWorkspaceExecutionHostId: LOCAL_EXECUTION_HOST_ID,
    settings: createGlobalSettingsFixture({
      botsEnabled: true,
      skipNewHomeChatConfirm: true
    }),
    unifiedTabsByWorktree: {
      [HOME]: [ownerHomeTab, ownerSideTab]
    },
    groupsByWorktree: {
      [HOME]: [
        {
          id: ownerHomeTab.groupId,
          worktreeId: HOME,
          activeTabId: ownerHomeTab.id,
          tabOrder: [ownerHomeTab.id, ownerSideTab.id]
        }
      ]
    },
    activeGroupIdByWorktree: { [HOME]: ownerHomeTab.groupId },
    activeTabIdByWorktree: { [HOME]: ownerHomeTab.id },
    activeTabTypeByWorktree: { [HOME]: 'agent-session' },
    activeTabId: ownerHomeTab.id
  })
}
export function requestMethodOf(request: unknown): string {
  return typeof request === 'object' &&
    request !== null &&
    'method' in request &&
    typeof request.method === 'string'
    ? request.method
    : ''
}

export function installWorkspaceAgentTest() {
  let stopSharing = (): void => {}
  // This account has sharing on, as main says it.
  beforeEach(async () => {
    stopSharing = (await offerTeamSharing()).stop
  })

  afterEach(() => {
    stopSharing()
    runtimeCompatibilityChecks.clear()
    publishBots([])
    useAppStore.setState(useAppStore.getInitialState(), true)
    setLocalRuntimeCapabilitiesForTests([])
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })
}
