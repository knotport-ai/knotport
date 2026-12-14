import { installCodexCatalogRevalidation } from '@/runtime/native-chat/model-catalogs/install-codex-catalog-revalidation'
import { targetCanWaitForModelCatalogCompletion } from '@/runtime/native-chat/requests/structured-agent-model-catalog-call'
import { AGENT_SESSION_MODEL_CATALOG_COMPLETION_RUNTIME_CAPABILITY } from '../../../../../../../shared/agent-session/capabilities/structured-agent-session-surface-capabilities'
import { useStructuredAgentSessionHostCapabilityState } from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability'
import type { AgentSessionModelCatalogResult } from '../../../../../../../shared/agent-session/agent-session-wire'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { recomputeOn } from '@/lib/recompute-on'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { modelMenuCatalogOwnershipContext } from '@/runtime/native-chat/model-catalogs/host-model-catalog-snapshots'
import {
  modelMenuRequestContext,
  subscribeModelMenuInvalidation
} from '@/runtime/native-chat/model-catalogs/model-menu-invalidation'

import { CODEX_MODEL_CATALOG_REVALIDATE_MS } from '../../../../../../../shared/agent-session/options/model-catalog/codex-model-catalog-freshness'

type VerifiedActiveCatalog = {
  key: string
  catalog: Exclude<AgentSessionModelCatalogResult, { origin: 'unknown' }>
}

export function useActiveCatalogDemand(
  codex: boolean,
  enabled: boolean,
  key: string,
  verified: { current: VerifiedActiveCatalog | undefined }
) {
  const running = useRef<string | null>(null)
  const [rereads, setRereads] = useState(0)
  const recheck = useCallback(() => setRereads((count) => count + 1), [])
  useEffect(() => {
    if (!enabled || !codex) {
      return
    }
    return installCodexCatalogRevalidation(recheck)
  }, [codex, enabled, recheck])
  const demand = useCallback(
    (ifStale?: true) => {
      const saved = verified.current
      if (
        ifStale &&
        codex &&
        (running.current === key ||
          (saved?.key === key &&
            Date.now() - saved.catalog.fetchedAt < CODEX_MODEL_CATALOG_REVALIDATE_MS))
      ) {
        return
      }
      recheck()
    },
    [codex, key, recheck, verified]
  )
  const markPending = useCallback((pending: string | null) => {
    running.current = pending
  }, [])
  return { markPending, demand, recheck, rereads }
}

const subscribeToNothing = (): (() => void) => () => {}

export function useActiveModelCatalogScope({
  codex,
  claude,
  enabled,
  target,
  sessionKey,
  fence,
  pinned
}: {
  codex: boolean
  claude: boolean
  enabled: boolean
  target: RuntimeClientTarget
  sessionKey: string
  fence: number | null
  pinned: boolean
}) {
  const readScope = useCallback(() => modelMenuRequestContext(target), [target])
  const watchScope = useCallback(
    (notify: () => void) =>
      (codex || claude) && enabled
        ? subscribeModelMenuInvalidation(target, notify)
        : subscribeToNothing(),
    [claude, codex, enabled, target]
  )
  const scope = useSyncExternalStore(watchScope, readScope, readScope)
  const catalogScope = useMemo(() => {
    if (!codex) {
      return undefined
    }
    const { runtime, account } = recomputeOn([scope, target], () =>
      modelMenuCatalogOwnershipContext(target)
    )
    return {
      runtime: `${runtime}\u0000${sessionKey}`,
      account,
      pinned,
      request: `${sessionKey}\u0000${fence}\u0000${pinned}\u0000${scope}`
    }
  }, [codex, fence, pinned, scope, sessionKey, target])
  const terminalWait =
    useStructuredAgentSessionHostCapabilityState(
      enabled && codex && targetCanWaitForModelCatalogCompletion(target) ? target : null,
      AGENT_SESSION_MODEL_CATALOG_COMPLETION_RUNTIME_CAPABILITY,
      false,
      true
    ) === 'supported'
  return { catalogScope, readScope, scope, terminalWait }
}

export function keepVerifiedActiveCatalog(
  held: { current: VerifiedActiveCatalog | undefined },
  key: string,
  catalog: AgentSessionModelCatalogResult | null,
  unavailable: boolean
): AgentSessionModelCatalogResult | null {
  if (unavailable) {
    held.current = undefined
  } else if (
    catalog &&
    catalog.origin !== 'unknown' &&
    catalog.verified &&
    !catalog.listingInProgress
  ) {
    held.current = { key, catalog }
  } else if (held.current?.key === key) {
    return held.current.catalog
  }
  return catalog
}
