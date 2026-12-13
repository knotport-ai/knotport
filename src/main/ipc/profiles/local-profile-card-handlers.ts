import type { IpcMain } from 'electron'
import type { RateLimitState } from '../../../shared/agent-usage/rate-limits/rate-limit-types'
import type {
  BuildProfileCardWithAgentOptions,
  BuildProfileCardWithAgentResult,
  LocalAgentMarkdownScanResult,
  LocalProfileCard,
  SaveLocalProfileCardArgs
} from '../../../shared/knotport-profiles/local-profile-card'
import { scanLocalAgentMarkdownFiles } from '../../knotport-profiles/local-profile-card/local-agent-markdown-scanner'
import {
  clearLocalProfileCard,
  readLocalProfileCard,
  writeLocalProfileCard
} from '../../knotport-profiles/local-profile-card/local-profile-card-store'
import { buildProfileCardWithAgent } from '../../knotport-profiles/local-profile-card/profile-card-agent-builder'
import type { Store } from '../../persistence/loading-store/store'
import type { CommitMessageAgentEnvironmentResolvers } from '../../text-generation/execution/commit-message-agent-environment'

export type LocalProfileCardHandlerDeps = {
  getAgentEnvResolvers?: () => CommitMessageAgentEnvironmentResolvers | undefined
  getRateLimits?: () => Promise<RateLimitState | null | undefined>
}

function collectKnownWorkspaceRoots(store: Store): string[] {
  const roots: string[] = []
  try {
    for (const repo of store.getRepos()) {
      if (repo.path) {
        roots.push(repo.path)
      }
    }
  } catch {
    // Ignore store read failures while scanning local roots.
  }
  try {
    for (const folder of store.getFolderWorkspaces()) {
      if (folder.folderPath && !folder.connectionId) {
        roots.push(folder.folderPath)
      }
    }
  } catch {
    // Ignore store read failures while scanning local roots.
  }
  return roots
}

export function registerLocalProfileCardHandlers(
  store: Store,
  ipc: Pick<IpcMain, 'handle'>,
  deps: LocalProfileCardHandlerDeps = {}
): void {
  ipc.handle('profileCard:scanLocalAgentMarkdown', (): Promise<LocalAgentMarkdownScanResult> => {
    const workspaceRoots = collectKnownWorkspaceRoots(store)
    return scanLocalAgentMarkdownFiles({ workspaceRoots })
  })

  ipc.handle('profileCard:getLocalProfileCard', (): Promise<LocalProfileCard | null> =>
    readLocalProfileCard()
  )

  ipc.handle(
    'profileCard:saveLocalProfileCard',
    (_event, args: SaveLocalProfileCardArgs): Promise<LocalProfileCard> =>
      writeLocalProfileCard(args ?? {})
  )

  ipc.handle(
    'profileCard:buildWithAgent',
    (
      _event,
      selectedSourceIds: string[],
      options?: BuildProfileCardWithAgentOptions
    ): Promise<BuildProfileCardWithAgentResult> => {
      const workspaceRoots = collectKnownWorkspaceRoots(store)
      const ids = Array.isArray(selectedSourceIds)
        ? selectedSourceIds.filter((id): id is string => typeof id === 'string')
        : []
      return buildProfileCardWithAgent(ids, options ?? {}, {
        getSettings: () => store.getSettings(),
        getAgentEnvResolvers: deps.getAgentEnvResolvers,
        getRateLimits: deps.getRateLimits,
        scanOptions: { workspaceRoots }
      })
    }
  )

  ipc.handle('profileCard:clearLocalProfileCard', (): Promise<void> => clearLocalProfileCard())
}
