import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type {
  AccountUsage,
  AccountUsageAnswer
} from '../../../../../shared/connections/connection-views'
import type { BotConnectorPermissionMode } from '../../../../../shared/context-adapters/types'
import { errorMessage } from '../../../../../shared/errors/error-message'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'
import { announceConnectionsChange } from './connections-changed'
import type { UsagePrincipal } from './connections-usage-rows'
import { useHostRead } from './use-host-read'

export type AccessChange = {
  principal: Pick<UsagePrincipal, 'id' | 'type'>
  connectorId: string
  mode: BotConnectorPermissionMode
  allowedRepos?: readonly string[]
}

export type AccountUsageState = {
  usage: readonly AccountUsage[]
  pending: ReadonlySet<string>
  /** Resolves false when the host refused; the old access is back on screen by then. */
  change: (change: AccessChange) => Promise<boolean>
  /** The same change for a dialog that shows the host's refusal itself. */
  assign: (change: AccessChange) => Promise<void>
}

const NO_USAGE: readonly AccountUsage[] = []

export const accessKey = (change: Pick<AccessChange, 'principal' | 'connectorId'>): string =>
  `${change.principal.type}:${change.principal.id}:${change.connectorId}`

function withChange(accounts: readonly AccountUsage[], change: AccessChange): AccountUsage[] {
  return accounts.map((entry) =>
    entry.connectorId === change.connectorId
      ? {
          ...entry,
          principals: entry.principals.map((access) => {
            if (access.id !== change.principal.id || access.type !== change.principal.type) {
              return access
            }
            const { allRepos: _all, allowedRepos, ...rest } = access
            const repos = change.allowedRepos ?? allowedRepos
            return {
              ...rest,
              mode: change.mode,
              isDefault: false,
              ...(repos && repos.length > 0 ? { allowedRepos: repos } : {})
            }
          })
        }
      : entry
  )
}

/** Sets one bot's or agent's access to one service, wherever on the page it is changed. */
export function setPrincipalAccess(
  target: SettingsHostScope['target'],
  { principal, connectorId, mode, allowedRepos }: AccessChange
): Promise<unknown> {
  const repos = allowedRepos ? { allowedRepos } : {}
  return principal.type === 'bot'
    ? callRuntimeRpc(target, 'contextAdapters.setBotPermission', {
        botId: principal.id,
        connectorId,
        mode,
        ...repos
      })
    : callRuntimeRpc(target, 'mcpHub.clients.setGrant', {
        client: principal.id,
        group: connectorId,
        mode,
        ...repos
      })
}

export function useAccountUsage(hostScope: SettingsHostScope): AccountUsageState {
  const { data, reload, replace } = useHostRead<AccountUsageAnswer>(
    hostScope,
    'contextAdapters.listAccountUsage'
  )
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set())
  const { target } = hostScope

  const change = useCallback(
    (next: AccessChange): Promise<boolean> => {
      const key = accessKey(next)
      setPending((current) => new Set(current).add(key))
      replace((answer) => ({ accounts: withChange(answer.accounts, next) }))
      return setPrincipalAccess(target, next)
        .then(
          () => {
            announceConnectionsChange()
            return true
          },
          async (error: unknown) => {
            toast.error(errorMessage(error))
            await reload()
            return false
          }
        )
        .finally(() => {
          setPending((current) => new Set([...current].filter((entry) => entry !== key)))
        })
    },
    [reload, replace, target]
  )

  const assign = useCallback(
    async (next: AccessChange): Promise<void> => {
      await setPrincipalAccess(target, next)
      announceConnectionsChange()
    },
    [target]
  )

  return { usage: data?.accounts ?? NO_USAGE, pending, change, assign }
}
