import { useEffect, useState } from 'react'
import { LOCAL_STREAM_REMOTE_ENVIRONMENT_ID } from '../../../../../shared/browser/browser-backend-mode'
import type { RuntimeCapability } from '../../../../../shared/remote-runtime/protocol/protocol-version'
import { subscribeRuntimeHostContactRegained } from '../../hosts/connections/runtime-host-contact-regained'
import { runtimeEnvironmentSupportsCapability } from './runtime-capability-proof'

/** Whether the paired runtime advertises a capability; false until it answers, while no runtime is given, and again after the client reconnects, since a reconnect may reach another runtime. */
export function useRuntimeEnvironmentCapability(
  environmentId: string | null | undefined,
  capability: RuntimeCapability
): boolean {
  const isLocalStreamRemote = environmentId === LOCAL_STREAM_REMOTE_ENVIRONMENT_ID
  const [contactGeneration, setContactGeneration] = useState(0)
  const key =
    environmentId && !isLocalStreamRemote
      ? `${environmentId}\n${capability}\n${contactGeneration}`
      : null
  const [answer, setAnswer] = useState<{ key: string; supported: boolean } | null>(null)
  useEffect(() => {
    if (!environmentId || isLocalStreamRemote) {
      return
    }
    return subscribeRuntimeHostContactRegained(environmentId, () =>
      setContactGeneration((generation) => generation + 1)
    )
  }, [environmentId, isLocalStreamRemote])
  useEffect(() => {
    if (!environmentId || !key || isLocalStreamRemote) {
      return
    }
    let cancelled = false
    void runtimeEnvironmentSupportsCapability(environmentId, capability)
      .then((supported) => {
        if (!cancelled) {
          setAnswer({ key, supported })
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAnswer({ key, supported: false })
        }
      })
    return () => {
      cancelled = true
    }
  }, [environmentId, capability, isLocalStreamRemote, key])
  return isLocalStreamRemote || (answer?.key === key && answer.supported)
}
