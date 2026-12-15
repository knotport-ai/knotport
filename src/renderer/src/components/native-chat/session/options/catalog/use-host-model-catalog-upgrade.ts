import { useEffect } from 'react'
import {
  readAgentSessionUnavailable,
  type AgentSessionUnavailable
} from '../../../../../../../shared/agent-session/failures/agent-session-availability'
import type { AgentSessionModelCatalogResult } from '../../../../../../../shared/agent-session/agent-session-wire'
import { settleStructuredAgentSessionBuiltinCatalog } from '../../../../../../../shared/agent-session/options/structured-agent-session-options'
import { callStructuredAgentModelCatalog } from '@/runtime/native-chat/requests/structured-agent-model-catalog-call'
import { structuredAgentSessionHostSupports } from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-support'
import { recordHostModelCatalogSnapshot } from '@/runtime/native-chat/model-catalogs/host-model-catalog-snapshots'
import { keepVerifiedActiveCatalog } from './use-active-model-catalog-scope'
import {
  isHostModelListingWaitInFlight,
  joinHostModelListingWait
} from '../../../../../../../shared/agent-session/options/model-catalog/host-model-listing-waits'
import { AGENT_SESSION_MODEL_CATALOG_RELIST_RUNTIME_CAPABILITY } from '../../../../../../../shared/agent-session/capabilities/structured-agent-session-surface-capabilities'
import { FOREGROUND_OWNER_DISCOVERY_RUNTIME_CAPABILITY } from '../../../../../../../shared/security/github-broker-contract'
import {
  type CatalogUpgradeInput,
  useModelCatalogDemandState
} from './use-model-catalog-demand-state'

/** Warm visible chats from the host catalog and share one listing wait per chat. Recheck held unavailability on agent changes, focus and turn edges. */
export function useHostModelCatalogUpgrade(args: CatalogUpgradeInput): {
  unavailable: AgentSessionUnavailable | null
  demandModelCatalog: (ifStale?: true, foreground?: AbortSignal) => void
} {
  const {
    activeOptionRecordRef,
    agent,
    antigravityAuthVersion,
    catalogKey,
    catalogScope,
    claude,
    enabled,
    fence,
    foregroundRelist,
    listingKey,
    newLaunch,
    onListingLanded,
    optionCatalog,
    markPending,
    reportedUnpickedModel,
    readScope,
    rereads,
    relistRevision,
    running,
    scope,
    sessionId,
    selectedModel,
    turnWhileSaid,
    target,
    terminalWait,
    updateOptionState,
    verdictKey,
    worktree,
    publishedScope,
    receiver,
    sentRelist,
    nextRelist,
    recordsNewChat,
    verified,
    recordingWait,
    demandModelCatalog,
    unavailable,
    setVerdict
  } = useModelCatalogDemandState(args)
  useEffect(() => {
    if (!enabled || !optionCatalog) {
      return
    }
    let stale = false
    markPending(catalogKey)
    // A read sent before the chat's first turn or send answers for the account a new chat pins;
    // so does the listing such a read waits on, whichever later run picks that up. Each new read decides alone.
    const readRecords = recordsNewChat.current
    const waitRecords =
      readRecords ||
      (recordingWait.current === listingKey && isHostModelListingWaitInFlight(listingKey))
    const params = {
      agent,
      sessionId,
      ...(selectedModel ? { selectedModel } : {}),
      ...(newLaunch && worktree ? { worktree } : {})
    }
    const currentRequest = () =>
      (!claude && !foregroundRelist) ||
      (scope === readScope() &&
        relistRevision ===
          (nextRelist.current?.key === catalogKey ? nextRelist.current.revision : undefined))
    const read = async (
      waitForListing: boolean,
      signal?: AbortSignal
    ): Promise<AgentSessionModelCatalogResult> => {
      const relisting =
        waitForListing && relistRevision !== undefined && sentRelist.current !== relistRevision
      const force =
        relisting &&
        (await structuredAgentSessionHostSupports(
          target,
          AGENT_SESSION_MODEL_CATALOG_RELIST_RUNTIME_CAPABILITY
        ))
      const foreground =
        force &&
        foregroundRelist &&
        target.kind === 'local' &&
        (await structuredAgentSessionHostSupports(
          target,
          FOREGROUND_OWNER_DISCOVERY_RUNTIME_CAPABILITY
        ))
      if (!currentRequest() || signal?.aborted) {
        return { origin: 'unknown' } as const
      }
      if (relisting) {
        sentRelist.current = relistRevision
      }
      return callStructuredAgentModelCatalog(
        target,
        {
          ...params,
          ...(waitForListing ? { waitForListing: true } : {}),
          ...(force ? { relist: true } : {}),
          ...(foreground ? { foregroundDiscovery: true } : {})
        },
        terminalWait || foreground ? signal : undefined
      )
    }
    const apply = (
      catalog: AgentSessionModelCatalogResult | null,
      settled = false,
      event: 'demand' | 'progress' = 'demand',
      records = readRecords
    ): boolean => {
      if (
        stale ||
        !currentRequest() ||
        (catalogScope && (publishedScope.current !== catalogScope || scope !== readScope()))
      ) {
        return false
      }
      if (!catalog?.listingInProgress || catalog.completionWaitEnded) {
        markPending(null)
      }
      const next = readAgentSessionUnavailable(catalog?.unavailable)
      setVerdict((current) => {
        const shown =
          current?.key === verdictKey &&
          !(
            current.unavailable?.reason === 'notSignedIn' &&
            current.authVersion !== antigravityAuthVersion
          )
            ? current.unavailable
            : null
        // Retain existing reasons during listing but never newly show stale ones; the shared wait’s reply decides.
        return (JSON.stringify(shown) === JSON.stringify(next) &&
          current?.authVersion === antigravityAuthVersion) ||
          (catalog?.listingInProgress === true && next !== null)
          ? current
          : { key: verdictKey, unavailable: next, authVersion: antigravityAuthVersion }
      })
      if (agent === 'codex') {
        catalog = keepVerifiedActiveCatalog(verified, catalogKey, catalog, next !== null)
      }
      // A new chat's answer is the account's a new chat pins, so the next chat starts from it.
      if (catalog && records) {
        recordHostModelCatalogSnapshot(target, agent, worktree ?? '', catalog)
      }
      receiver.current(catalog, settled ? 'settled' : event, catalogScope)
      return true
    }
    let leave: (() => void) | null = null
    const waitForListing = (): void => {
      recordingWait.current = waitRecords ? listingKey : null
      leave = joinHostModelListingWait(
        listingKey,
        (signal) => read(true, signal),
        (catalog) => {
          const accepted = apply(
            catalog,
            catalog !== null && !catalog.listingInProgress && catalog.origin !== 'unknown',
            'progress',
            waitRecords
          )
          if (accepted && catalog && catalog.origin !== 'unknown' && !catalog.listingInProgress) {
            onListingLanded?.()
          }
        },
        undefined,
        terminalWait || claude
      )
    }
    if (foregroundRelist) {
      // One foreground menu request owns its transport and result; it never joins background waits.
      const privateRead = new AbortController()
      leave = () => privateRead.abort()
      const signal = AbortSignal.any([privateRead.signal, foregroundRelist])
      void read(true, signal)
        .then((catalog) => {
          if (!signal.aborted) {
            apply(catalog, true)
          }
        })
        .catch(() => {
          if (!signal.aborted) {
            apply(null)
          }
        })
    } else if (relistRevision !== undefined || isHostModelListingWaitInFlight(listingKey)) {
      // Register a newly chosen target with the host's shared in-flight discovery.
      if (selectedModel) {
        void read(false)
          .then((catalog) => apply(catalog))
          .catch(() => {})
      }
      // A joined listing is still pending, so it cannot settle the seed as installed inventory.
      updateOptionState((current) =>
        current.record === activeOptionRecordRef.current
          ? settleStructuredAgentSessionBuiltinCatalog(current, true)
          : current
      )
      waitForListing()
    } else {
      void read(false)
        .then((catalog) => {
          if (stale) {
            return
          }
          const accepted = apply(catalog)
          // Only hosts reporting an active listing support the wait parameter.
          if (accepted && catalog.listingInProgress === true) {
            waitForListing()
          }
        })
        .catch(() => {
          if (!stale) {
            apply(null)
          }
        })
    }
    return () => {
      stale = true
      markPending(null)
      leave?.()
    }
  }, [
    activeOptionRecordRef,
    agent,
    antigravityAuthVersion,
    catalogKey,
    catalogScope,
    claude,
    enabled,
    fence,
    foregroundRelist,
    listingKey,
    newLaunch,
    onListingLanded,
    optionCatalog,
    markPending,
    reportedUnpickedModel,
    readScope,
    rereads,
    relistRevision,
    running,
    scope,
    sessionId,
    selectedModel,
    turnWhileSaid,
    target,
    terminalWait,
    updateOptionState,
    verdictKey,
    receiver,
    publishedScope,
    verified,
    nextRelist,
    sentRelist,
    recordsNewChat,
    setVerdict,
    recordingWait,
    worktree
  ])
  return { unavailable, demandModelCatalog }
}
