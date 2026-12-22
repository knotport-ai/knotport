import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { errorMessage } from '../../../../../shared/errors/error-message'
import type {
  HubAttachAnswer,
  HubClientEntry,
  HubClientView,
  HubDetachAnswer
} from '../../../../../shared/mcp-hub/hub-client-views'
import type { HubToolGroup } from '../../../../../shared/mcp-hub/hub-tool-groups'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'
import { announceConnectionsChange } from './connections-changed'
import { setPrincipalAccess, type AccessChange } from './use-account-usage'
import { useHostRead } from './use-host-read'

export type AttachRequest = { agent: string; manage?: readonly HubToolGroup[] }

export type ExternalAgentsState = {
  /** Null until the host answers. */
  clients: readonly HubClientView[] | null
  failed: boolean
  /** `clientId:group` of each access being saved. */
  pending: ReadonlySet<string>
  setAccess: (
    client: HubClientView,
    group: HubToolGroup,
    change: Pick<AccessChange, 'mode' | 'allowedRepos'>
  ) => void
  setManaged: (client: HubClientView, group: HubToolGroup, managed: boolean) => void
  rename: (client: HubClientView, label: string) => void
  /** What attaching would write and offer; nothing is changed. Rejects with the host's reason. */
  plan: (request: AttachRequest) => Promise<HubAttachAnswer>
  attach: (request: AttachRequest) => Promise<HubAttachAnswer>
  detach: (clientId: string, force?: boolean) => Promise<HubDetachAnswer>
  entry: (clientId: string) => Promise<HubClientEntry>
}

export const groupKey = (clientId: string, group: string): string => `${clientId}:${group}`

export function useExternalAgents(hostScope: SettingsHostScope): ExternalAgentsState {
  const { target } = hostScope
  const { data, failed } = useHostRead<{ clients: HubClientView[] }>(
    hostScope,
    'mcpHub.clients.list'
  )
  const [pending, setPending] = useState<ReadonlySet<string>>(() => new Set())

  /** Runs one change behind its own spinner; the page reads the host again whatever came of it. */
  const save = useCallback((key: string, work: () => Promise<unknown>): void => {
    setPending((current) => new Set(current).add(key))
    void work()
      .catch((error: unknown) => toast.error(errorMessage(error)))
      .finally(() => {
        setPending((current) => new Set([...current].filter((entry) => entry !== key)))
        announceConnectionsChange()
      })
  }, [])

  return {
    clients: data ? (data.clients ?? []) : null,
    failed,
    pending,
    setAccess: (client, group, change) =>
      save(groupKey(client.id, group), () =>
        setPrincipalAccess(target, {
          principal: { id: client.id, type: 'external_client' },
          connectorId: group,
          ...change
        })
      ),
    setManaged: (client, group, managed) =>
      save(groupKey(client.id, group), () =>
        callRuntimeRpc(target, 'mcpHub.clients.setManaged', { client: client.id, group, managed })
      ),
    rename: (client, label) =>
      save(client.id, () =>
        callRuntimeRpc(target, 'mcpHub.clients.rename', { client: client.id, label })
      ),
    plan: (request) =>
      callRuntimeRpc<HubAttachAnswer>(target, 'mcpHub.clients.attach', {
        ...request,
        dryRun: true
      }),
    attach: async (request) => {
      const answer = await callRuntimeRpc<HubAttachAnswer>(target, 'mcpHub.clients.attach', request)
      announceConnectionsChange()
      return answer
    },
    detach: async (client, force) => {
      const answer = await callRuntimeRpc<HubDetachAnswer>(target, 'mcpHub.clients.detach', {
        client,
        ...(force ? { force } : {})
      })
      announceConnectionsChange()
      return answer
    },
    entry: (client) => callRuntimeRpc<HubClientEntry>(target, 'mcpHub.clients.entry', { client })
  }
}
