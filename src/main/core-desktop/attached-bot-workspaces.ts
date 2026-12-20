import { isAbsolute, resolve } from 'node:path'
import type { Bot } from '../../shared/bot-types'
import { selectLocalBotHomeTabs } from '../../shared/bots/bot-home-tab'
import { BOT_HOME_NAME } from '../../shared/bots/bot-home-of'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import type { FolderWorkspace } from '../../shared/folder-workspaces/folder-workspace-types'
import { getDefaultWorkspaceSession } from '../../shared/knotport-profiles/constants'
import type { ProjectGroup } from '../../shared/project/groups/project-group-types'
import { folderWorkspaceKey } from '../../shared/workspace/identity/workspace-scope'
import type { Tab } from '../../shared/workspace-layout/tab-groups/tab-types'
import type { RuntimeStore } from '../runtime/construction/runtime-store-contract'

type WorkspaceReader = Pick<
  RuntimeStore,
  'getFolderWorkspace' | 'getProjectGroup' | 'getWorkspaceSession'
>

type BotWorkspace = { bot: Bot; folder: FolderWorkspace; group: ProjectGroup }

export function attachedBotWorkspaces(
  store: WorkspaceReader,
  bots: readonly Bot[]
): BotWorkspace[] {
  return bots.flatMap((bot) => {
    const folder = store.getFolderWorkspace?.(bot.folderWorkspaceId)
    if (
      !folder ||
      !isAbsolute(folder.folderPath) ||
      folder.connectionId ||
      (folder.executionHostId && folder.executionHostId !== LOCAL_EXECUTION_HOST_ID)
    ) {
      return []
    }
    const group = store.getProjectGroup?.(folder.projectGroupId)
    if (
      bot.hostId !== LOCAL_EXECUTION_HOST_ID ||
      !group?.parentPath ||
      !isAbsolute(group.parentPath) ||
      group.connectionId ||
      (group.executionHostId && group.executionHostId !== LOCAL_EXECUTION_HOST_ID) ||
      resolve(group.parentPath, bot.folder) !== resolve(folder.folderPath)
    ) {
      return []
    }
    return [{ bot, folder, group }]
  })
}

export function attachedWorkspaceCatalog(workspaces: readonly BotWorkspace[]) {
  const groups = new Map<string, ProjectGroup>()
  const folderWorkspaces = workspaces.map(({ bot, folder, group }): FolderWorkspace => {
    groups.set(group.id, {
      id: group.id,
      name: group.name,
      parentPath: null,
      parentGroupId: null,
      createdFrom: group.createdFrom,
      tabOrder: group.tabOrder,
      isCollapsed: group.isCollapsed,
      color: group.color,
      createdAt: group.createdAt,
      updatedAt: group.updatedAt
    })
    return {
      id: folder.id,
      projectGroupId: group.id,
      name: bot.name,
      folderPath: folder.folderPath,
      executionHostId: LOCAL_EXECUTION_HOST_ID,
      linkedTask: null,
      comment: '',
      isArchived: folder.isArchived,
      isUnread: false,
      isPinned: folder.isPinned,
      sortOrder: folder.sortOrder,
      lastActivityAt: folder.lastActivityAt,
      createdAt: folder.createdAt,
      updatedAt: folder.updatedAt
    }
  })
  return { folderWorkspaces, projectGroups: [...groups.values()] }
}

export function attachedHomeSession(store: WorkspaceReader, workspaces: readonly BotWorkspace[]) {
  const saved = workspaces.length ? store.getWorkspaceSession?.(LOCAL_EXECUTION_HOST_ID) : undefined
  const unifiedTabs: NonNullable<ReturnType<typeof getDefaultWorkspaceSession>['unifiedTabs']> = {}
  const tabGroups: NonNullable<ReturnType<typeof getDefaultWorkspaceSession>['tabGroups']> = {}
  for (const { bot, folder } of workspaces) {
    const key = folderWorkspaceKey(folder.id)
    const tabs = saved?.unifiedTabs?.[key]
    const home = tabs && selectLocalBotHomeTabs(tabs, bot, () => true)?.home
    if (home) {
      const tab: Tab = {
        id: home.id,
        entityId: home.entityId,
        groupId: home.groupId,
        worktreeId: key,
        executionHostId: LOCAL_EXECUTION_HOST_ID,
        contentType: 'agent-session',
        label: BOT_HOME_NAME,
        customLabel: null,
        color: null,
        sortOrder: home.sortOrder,
        createdAt: home.createdAt,
        isPinned: true,
        agentSessionAgent: home.agentSessionAgent ?? bot.agent
      }
      unifiedTabs[key] = [tab]
      tabGroups[key] = [
        { id: tab.groupId, worktreeId: key, activeTabId: tab.id, tabOrder: [tab.id] }
      ]
    }
  }
  return { ...getDefaultWorkspaceSession(), unifiedTabs, tabGroups }
}

export function attachedBotCard(bot: Bot): Bot {
  return {
    id: bot.id,
    name: bot.name,
    hostId: bot.hostId,
    folder: bot.folder,
    folderWorkspaceId: bot.folderWorkspaceId,
    agent: bot.agent,
    avatar: bot.avatar,
    avatarRevision: bot.avatarRevision,
    avatarRevisionEpoch: bot.avatarRevisionEpoch,
    paused: bot.paused,
    createdAt: bot.createdAt,
    updatedAt: bot.updatedAt,
    sidebarOrder: bot.sidebarOrder,
    chatSessionId: bot.chatSessionId,
    notifications: { ...bot.notifications },
    members: [],
    slack: null,
    linear: null,
    github: null
  }
}
