import type { Bot } from '../../shared/bot-types'
import type { KnotportAccountService } from '../knotport-profiles/knotport-account-service'
import type { Store } from '../persistence/loading-store/store'
import type { KnotportRuntimeService } from '../runtime/knotport-runtime'
import type { resolveCommitMessageSettings } from '../text-generation/commit-message-text-generation'

export type DesktopPeoplePorts = {
  listBots?: () => readonly Bot[]
  getRuntime?: () => KnotportRuntimeService | null
  getSettings?: () => Parameters<typeof resolveCommitMessageSettings>[0] &
    Partial<ReturnType<Store['getSettings']>>
  profileDirectory?: string
  canonicalBotHost?: boolean
  accountService?: KnotportAccountService | null
}

export function desktopPeopleRuntimePorts(
  runtime: KnotportRuntimeService,
  store: Store,
  canonicalBotHost: boolean,
  accountService: KnotportAccountService | null
): DesktopPeoplePorts {
  return {
    listBots: () => store.getBots(),
    getRuntime: () => runtime,
    getSettings: () => store.getSettings(),
    profileDirectory: store.getProfileStorageDirectory(),
    canonicalBotHost,
    accountService
  }
}
