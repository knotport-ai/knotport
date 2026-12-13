import { useMemo } from 'react'
import { toast } from 'sonner'
import { useAppStoreWithHostStatuses } from '@/store/slices/runtime-status/views/use-runtime-status-view'
import { readRuntimeStatuses } from '@/store/slices/runtime-status/views/runtime-status-owner'
import { openBotHomeTab, readBots, refreshBots, startBotSession, useBots } from '@/lib/bot-catalog'
import { appendNativeChatDraftCache } from '@/components/native-chat/drafts/native-chat-draft-views'
import { structuredAgentSessionDraftScopeKey } from '@/components/native-chat/drafts/native-chat-draft-scope'
import { requestNativeChatComposerFocus } from '@/components/native-chat/composer/focus/native-chat-composer-focus-intent'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import { findWorktreeById } from '@/store/github/refresh/worktree-refresh'
import { isBotHome } from '../../../../shared/bots/bot-homes'
import { DEFAULT_BOTS } from '../../../../shared/bots/default-bots'
import { resolveBotProjectContext } from '../../../../shared/bots/bot-project-context'
import { resolveWorkspaceAgent } from '../../../../shared/bots/workspace-agent-resolution'
import { structuredAgentSessionTabId } from '../../../../shared/agent-session/view/structured-agent-session-projection'
import type { AppState } from '@/store/types'
import type { RuntimeStatuses } from '@/store/slices/runtime-status/views/runtime-status-owner'
import { selectFolderAncestorsByIdentity } from '@/store/slices/worktrees/metadata/folder-ancestors-by-identity'
import type { Bot } from '../../../../shared/bot-types'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import type { Project } from '../../../../shared/project/project-types'
import type { Worktree } from '../../../../shared/worktree/types'
import { getWorktreeHostIdentity } from '../../../../shared/worktree/host-qualified-identity'
import { botErrorMessage } from './bot-presentation'
import { openBotSession, startAndOpenBotChat } from './bot-session-open'

export { selectFolderAncestorsByIdentity }

type BotWorkerRow = Pick<Worktree, 'id' | 'hostId'>

const NO_FOLDERS: readonly FolderWorkspace[] = []
const ASK_ANYTHING_NAME = DEFAULT_BOTS.find((bot) => bot.id === 'ask-anything')?.name

/** The bot whose home this workspace sits under, while Hide bot workspaces is off and it shows in its project too. */
export function useWorktreeBot(worktree: BotWorkerRow, botsEnabled: boolean): Bot | null {
  // One subscription per card; absent reads as on, like the persisted default.
  const folders = useAppStoreWithHostStatuses((s, statuses) =>
    botsEnabled && s.hideBotCreatedWorkspaces === false
      ? selectFolderAncestors(s, statuses, worktree)
      : NO_FOLDERS
  )
  return botOfFolders(folders, useBots(folders.length > 0))
}

/** The bot owning the nearest of `folders` that is a bot's home. */
export function botOfFolders(
  folders: readonly FolderWorkspace[],
  bots: readonly Bot[]
): Bot | null {
  for (let i = 0; i < folders.length; i += 1) {
    const folder = folders[i]
    for (let j = 0; j < bots.length; j += 1) {
      if (isBotHome(folder, bots[j])) {
        return bots[j]
      }
    }
  }
  return null
}

/** The folder workspaces the sidebar nests this workspace beneath, nearest first. */
export function selectFolderAncestors(
  state: AppState,
  statuses: RuntimeStatuses,
  worktree: BotWorkerRow
): readonly FolderWorkspace[] {
  return (
    selectFolderAncestorsByIdentity(state, statuses).get(getWorktreeHostIdentity(worktree)) ??
    NO_FOLDERS
  )
}

export function pickDefaultBot(bots: readonly Bot[]): Bot | null {
  if (bots.length === 0) {
    return null
  }
  return (
    bots.find((bot) => bot.name === ASK_ANYTHING_NAME && !bot.paused) ??
    bots.find((bot) => bot.name === ASK_ANYTHING_NAME) ??
    bots.find((bot) => !bot.paused) ??
    bots[0] ??
    null
  )
}

export function resolvePreferredBotForRepo(
  bots: readonly Bot[],
  projects: readonly Project[],
  repoId: string | null | undefined
): Bot | null {
  if (!repoId || bots.length === 0) {
    return null
  }
  for (const bot of bots) {
    const context = resolveBotProjectContext({ bot, projects, isOwnerTurn: false })
    if (context.effectiveSkillRepoIds.includes(repoId)) {
      return bot
    }
  }
  return null
}

export function resolveBotOwnerOfWorktreeFromState(
  state: AppState,
  statuses: RuntimeStatuses,
  worktreeId: string | null,
  bots: readonly Bot[]
): Bot | null {
  if (!worktreeId || bots.length === 0) {
    return null
  }
  const homeBot = resolveWorkspaceAgent(bots, worktreeId)?.agent ?? null
  if (homeBot) {
    return homeBot
  }
  const worktree = findWorktreeById(state, worktreeId)
  if (!worktree) {
    return null
  }
  return (
    botOfFolders(selectFolderAncestors(state, statuses, worktree), bots) ??
    resolvePreferredBotForRepo(bots, state.projects, worktree.repoId)
  )
}

/** Resolves the Bot that owns a worker worktree (or Bot home), or null for an unlinked repo checkout. */
export function useBotOwnerOfWorktree(worktreeId: string | null): Bot | null {
  const bots = useBots()
  const folders = useAppStoreWithHostStatuses((state, statuses) => {
    if (!worktreeId) {
      return NO_FOLDERS
    }
    const worktree = findWorktreeById(state, worktreeId)
    return worktree ? selectFolderAncestors(state, statuses, worktree) : NO_FOLDERS
  })
  const repoId = useAppStore((state) =>
    worktreeId ? (findWorktreeById(state, worktreeId)?.repoId ?? null) : null
  )
  const projects = useAppStore((state) => state.projects)
  return useMemo(() => {
    if (!worktreeId || bots.length === 0) {
      return null
    }
    return (
      resolveWorkspaceAgent(bots, worktreeId)?.agent ??
      botOfFolders(folders, bots) ??
      resolvePreferredBotForRepo(bots, projects, repoId)
    )
  }, [bots, folders, projects, repoId, worktreeId])
}

export function useOwningOrDefaultBot(worktreeId: string | null): {
  owner: Bot | null
  defaultBot: Bot | null
  targetBot: Bot | null
  bots: readonly Bot[]
} {
  const bots = useBots()
  const owner = useBotOwnerOfWorktree(worktreeId)
  const defaultBot = useMemo(() => pickDefaultBot(bots), [bots])
  return { owner, defaultBot, targetBot: owner ?? defaultBot, bots }
}

export function resolveActiveOwningOrDefaultBot(worktreeId: string | null): Bot | null {
  const bots = readBots()
  if (bots.length === 0) {
    return null
  }
  const state = useAppStore.getState()
  const statuses = readRuntimeStatuses()
  return (
    resolveBotOwnerOfWorktreeFromState(state, statuses, worktreeId, bots) ?? pickDefaultBot(bots)
  )
}

export function launchBotTopicOrHomeChat(bot: Bot, mode: 'topic' | 'home' = 'topic'): void {
  const onError = (error: unknown): void => void toast.error(botErrorMessage(error))
  if (mode === 'home') {
    void openBotHomeTab(bot).catch(onError)
    return
  }
  startAndOpenBotChat(bot, () => startBotSession(bot, { agent: bot.agent }), onError)
}

export async function handoffTaskToBot({
  title,
  url,
  identifier,
  repoId
}: {
  title: string
  url: string
  identifier: string
  repoId?: string | null
}): Promise<void> {
  let bots = readBots()
  if (bots.length === 0) {
    await refreshBots()
    bots = readBots()
  }
  const state = useAppStore.getState()
  const targetBot = resolvePreferredBotForRepo(bots, state.projects, repoId) ?? pickDefaultBot(bots)
  if (!targetBot) {
    toast.info(
      translate('bots.tasks.createBotFirst', 'Create a bot first to start working on this task.')
    )
    return
  }
  try {
    const sessionId = await startBotSession(targetBot, { agent: targetBot.agent })
    const draft = `${identifier}: ${title}\n${url}`
    appendNativeChatDraftCache(structuredAgentSessionDraftScopeKey(sessionId), draft)
    openBotSession(targetBot, sessionId)
    requestNativeChatComposerFocus(structuredAgentSessionTabId(sessionId), { revealDraft: true })
  } catch (error) {
    toast.error(botErrorMessage(error))
  }
}
