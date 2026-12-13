import type { OrderedAccountProvider } from '../../../shared/agent-accounts/provider-account-order'
import type {
  ClaudeManagedAccount,
  CodexManagedAccount
} from '../../../shared/agent-accounts/managed-account-types'
import type { AutomaticAccountSwitchSettings } from '../../../shared/settings/host-owned-settings'
import type { GlobalSettings } from '../../../shared/settings/global-settings-types'
import type { RuntimeStore } from '../../runtime/construction/runtime-store-contract'
import {
  usageLimitContinueIdentity,
  type HostUsageLimitCut
} from '../../native-chat/agent-session-wire/recovery/structured-agent-session-usage-limit-chain'
import { hostSelectionId } from './host-account-mutation-queue'
import type { AutomaticAccountSwitchCut } from './automatic-switch-adapter'

export type { AutomaticAccountSwitchCut }
export type AutomaticAccountSwitchRequest = {
  provider: OrderedAccountProvider
  cuts: readonly AutomaticAccountSwitchCut[]
  isCurrent: (cut: AutomaticAccountSwitchCut) => boolean
  commitAtCut: <T>(cut: AutomaticAccountSwitchCut, run: () => Promise<T>) => Promise<T | undefined>
}
export type AccountSwitchSettings = ReturnType<RuntimeStore['getSettings']> &
  Pick<
    AutomaticAccountSwitchSettings,
    'automaticAccountSwitching' | 'accountCooldowns' | 'automaticAccountSwitchHandledCuts'
  > &
  Partial<Pick<GlobalSettings, 'httpProxyUrl' | 'httpProxyBypassRules' | 'pausedAccounts'>>
export type AccountSwitchStatePatch = Pick<
  AutomaticAccountSwitchSettings,
  'accountCooldowns' | 'automaticAccountSwitchHandledCuts'
>
export type ManagedAccountLane = {
  provider: OrderedAccountProvider
  accounts: (
    settings: AccountSwitchSettings
  ) => readonly (ClaudeManagedAccount | CodexManagedAccount)[] | undefined
  hostId: (settings: AccountSwitchSettings) => string | null
}
export const MANAGED_ACCOUNT_LANES: Record<OrderedAccountProvider, ManagedAccountLane> = {
  claude: {
    provider: 'claude',
    accounts: (settings) => settings.claudeManagedAccounts,
    hostId: (settings) => hostSelectionId('claude', settings)
  },
  codex: {
    provider: 'codex',
    accounts: (settings) => settings.codexManagedAccounts,
    hostId: (settings) => hostSelectionId('codex', settings)
  }
}

export const automaticSwitchCutIdentity = (
  id: string,
  cut: Pick<HostUsageLimitCut, 'turnItemId' | 'resetsAt'>
): string => `${id}:${usageLimitContinueIdentity(cut)}`

/** Same-provider automatic multi-account quota rotation is disabled. */
export async function switchAccountAfterLimit(
  _request: AutomaticAccountSwitchRequest,
  _deps: unknown
): Promise<(AutomaticAccountSwitchCut & { movedTo?: string }) | undefined> {
  return undefined
}
