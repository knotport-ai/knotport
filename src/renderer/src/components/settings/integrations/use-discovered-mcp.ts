import { useCallback, useState } from 'react'
import { toast } from 'sonner'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import type {
  DiscoveredMcpAnswer,
  McpShareTarget
} from '../../../../../shared/connections/connection-views'
import { errorMessage } from '../../../../../shared/errors/error-message'
import type { SettingsHostScope } from '../host-scope/settings-host-scope'
import { announceConnectionsChange } from './connections-changed'
import { useHostRead } from './use-host-read'

export type DiscoveredMcpState = {
  /** Null until the host answers. */
  answer: DiscoveredMcpAnswer | null
  failed: boolean
  scanning: boolean
  /** The server whose sharing is being changed. */
  sharingKey: string | null
  rescan: () => void
  share: (key: string, target: Pick<McpShareTarget, 'kind' | 'id'>, on: boolean) => void
}

export function useDiscoveredMcp(hostScope: SettingsHostScope): DiscoveredMcpState {
  const { target } = hostScope
  const { data, failed, reload } = useHostRead<DiscoveredMcpAnswer>(
    hostScope,
    'mcpHub.discovered.list'
  )
  const [scanning, setScanning] = useState(false)
  const [sharingKey, setSharingKey] = useState<string | null>(null)

  const rescan = useCallback(() => {
    setScanning(true)
    void reload().finally(() => setScanning(false))
  }, [reload])

  const share = useCallback<DiscoveredMcpState['share']>(
    (key, { kind, id }, on) => {
      setSharingKey(key)
      void callRuntimeRpc(target, 'mcpHub.discovered.share', { key, target: { kind, id }, on })
        .catch((error: unknown) => toast.error(errorMessage(error)))
        .finally(() => {
          setSharingKey(null)
          announceConnectionsChange()
        })
    },
    [target]
  )

  return { answer: data?.servers ? data : null, failed, scanning, sharingKey, rescan, share }
}
