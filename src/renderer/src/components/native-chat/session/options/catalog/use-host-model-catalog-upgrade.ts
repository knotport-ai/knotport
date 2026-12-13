import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type MutableRefObject
} from 'react'
import {
  readAgentSessionUnavailable,
  type AgentSessionUnavailable
} from '../../../../../../../shared/agent-session/failures/agent-session-availability'
import type { AgentSessionModelCatalogResult } from '../../../../../../../shared/agent-session/agent-session-wire'
import type { AgentType } from '../../../../../../../shared/agent-status/contracts/agent-status-types'
import type { AgentSessionOptionCatalog } from '../../../../../../../shared/agent-session/options/catalog-providers/agent-session-option-catalog-types'
import {
  settleStructuredAgentSessionBuiltinCatalog,
  type StructuredAgentSessionOptionState
} from '../../../../../../../shared/agent-session/options/structured-agent-session-options'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { callStructuredAgentModelCatalog } from '@/runtime/native-chat/requests/structured-agent-model-catalog-call'
import { recordHostModelCatalogSnapshot } from '@/runtime/native-chat/model-catalogs/host-model-catalog-snapshots'
import type { StructuredAgentModelCatalogScope } from '../../../../../../../shared/agent-session/options/reconciliation/structured-agent-session-catalog-scope'
import {
  keepVerifiedActiveCatalog,
  useActiveCatalogDemand,
  useActiveModelCatalogScope
} from './use-active-model-catalog-scope'
import {
  readAntigravityChatAuthVersion,
  subscribeAntigravityChatSignIns
} from '@/runtime/provider-accounts/sign-in/antigravity-chat-sign-in-status'
import {
  structuredAgentSessionHostKey,
  useStructuredAgentSessionHostCapabilityState
} from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability'
import type { StructuredAgentSessionOptionRecord } from '../../../../../../../shared/agent-session/options/reconciliation/structured-agent-session-option-state'
import {
  isHostModelListingWaitInFlight,
  joinHostModelListingWait
} from '../../../../../../../shared/agent-session/options/model-catalog/host-model-listing-waits'
import { usesModelSpecificAcpEfforts } from '../../../../../../../shared/agent-session/options/model-catalog/agent-model-catalog-ownership'
import { AGENT_SESSION_MODEL_EFFORT_DISCOVERY_CAPABILITY } from '../../../../../../../shared/agent-session/capabilities/structured-agent-session-surface-capabilities'

const subscribeToNothing = (): (() => void) => () => {}

/** Warm visible chats from the host catalog and share one listing wait per chat. Recheck held unavailability on agent changes, focus and turn edges. */
export function useHostModelCatalogUpgrade(args: {
  agent: AgentType
  selectedModel?: string
  sessionId: string
  target: RuntimeClientTarget
  optionCatalog: AgentSessionOptionCatalog | null
  /** The pane is on screen: a read can start a listing process, so hidden restored tabs must not. */
  enabled: boolean
  /** A launch runs the CLI default when nothing is seeded; a reopened session may not. */
  newLaunch: boolean
  /** Where the launch runs: the host names no default its config could replace. */
  worktree?: string
  /** The chat has a turn or a send, so its answers are its own account's, which a new chat may no longer pin. */
  hasTurn?: boolean
  fence: number | null
  /** The chat's running turn: one running proves its start, which the host re-checks against. */
  turnId?: string | null
  /** A new chat’s unpicked reported model may establish the configured default; refresh the next chat’s first-frame cache. */
  reportedUnpickedModel?: boolean
  /** The host runs the chat's agent: a reason its start gave ends with it. */
  providerRunning?: boolean
  /** A listing landed after the chat's options were read, which answered without it. */
  onListingLanded?: () => void
  receiveCatalog: (
    catalog: AgentSessionModelCatalogResult | null,
    event: 'demand' | 'progress' | 'settled',
    scope?: StructuredAgentModelCatalogScope
  ) => void
  setModelCatalogScope?: (
    scope: StructuredAgentModelCatalogScope,
    seed: AgentSessionOptionCatalog | null
  ) => boolean
  activeOptionRecordRef: MutableRefObject<StructuredAgentSessionOptionRecord>
  updateOptionState: (
    update: (current: StructuredAgentSessionOptionState) => StructuredAgentSessionOptionState
  ) => void
}): { unavailable: AgentSessionUnavailable | null; demandModelCatalog: (ifStale?: true) => void } {
  const {
    activeOptionRecordRef,
    agent,
    enabled,
    fence,
    newLaunch,
    onListingLanded,
    optionCatalog,
    sessionId,
    setModelCatalogScope,
    target,
    updateOptionState,
    worktree
  } = args
  // Agent start/stop invalidates reasons derived from its previous run.
  const running = args.providerRunning === true
  const recordsLaunch = newLaunch && args.hasTurn !== true && (agent !== 'codex' || !running)
  const receiver = useRef(args.receiveCatalog)
  const verified = useRef<Parameters<typeof keepVerifiedActiveCatalog>[0]['current']>(undefined)
  const recordsNewChat = useRef(recordsLaunch)
  const recordingWait = useRef<string | null>(null)
  useEffect(() => {
    receiver.current = args.receiveCatalog
    recordsNewChat.current = recordsLaunch
  }, [args.receiveCatalog, recordsLaunch])
  const waitKey = `${structuredAgentSessionHostKey(target)}\u0000${agent}\u0000${sessionId}`
  const { catalogScope, scope, readScope, terminalWait } = useActiveModelCatalogScope({
    codex: agent === 'codex',
    enabled,
    target,
    sessionKey: waitKey,
    fence,
    pinned: running
  })
  const catalogKey = catalogScope?.request ?? waitKey
  const listingKey = terminalWait ? `${catalogKey}\u0000completion` : catalogKey
  const publishedScope = useRef(catalogScope)
  useLayoutEffect(() => {
    publishedScope.current = catalogScope
    if (catalogScope && setModelCatalogScope?.(catalogScope, optionCatalog)) {
      verified.current = undefined
    }
  }, [catalogScope, optionCatalog, setModelCatalogScope])
  // Re-read Antigravity's catalog and drop stale signed-out verdicts on sign-in or auth changes across threads.
  const antigravityAuthVersion = useSyncExternalStore(
    agent === 'antigravity' && enabled ? subscribeAntigravityChatSignIns : subscribeToNothing,
    () => (agent === 'antigravity' ? readAntigravityChatAuthVersion(target) : 0),
    () => 0
  )
  const [verdict, setVerdict] = useState<{
    key: string
    unavailable: AgentSessionUnavailable | null
    authVersion: number
  } | null>(null)
  const unavailable =
    verdict?.key === catalogKey &&
    !(
      verdict.unavailable?.reason === 'notSignedIn' &&
      verdict.authVersion !== antigravityAuthVersion
    )
      ? verdict.unavailable
      : null
  const { markPending, demand, recheck, rereads } = useActiveCatalogDemand(
    agent === 'codex',
    enabled,
    catalogKey,
    verified
  )
  // Rechecking a refused Command spawns a login shell, so focus and turn edges leave it to picker opens.
  const said = unavailable !== null && unavailable.reason !== 'agentCommandNotRunnable'
  const turnWhileSaid = said ? (args.turnId ?? null) : null
  const reportedUnpickedModel = args.reportedUnpickedModel === true
  const canDiscoverEfforts =
    useStructuredAgentSessionHostCapabilityState(
      usesModelSpecificAcpEfforts(agent) ? target : null,
      AGENT_SESSION_MODEL_EFFORT_DISCOVERY_CAPABILITY
    ) === 'supported'
  const selectedModel = canDiscoverEfforts ? args.selectedModel : undefined
  useEffect(() => {
    if (!said) {
      return
    }
    window.addEventListener('focus', recheck)
    return () => window.removeEventListener('focus', recheck)
  }, [said, recheck])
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
    const read = (waitForListing: boolean, signal?: AbortSignal) =>
      callStructuredAgentModelCatalog(
        target,
        waitForListing ? { ...params, waitForListing } : params,
        signal
      )
    const apply = (
      catalog: AgentSessionModelCatalogResult | null,
      settled = false,
      event: 'demand' | 'progress' = 'demand',
      records = readRecords
    ): boolean => {
      if (
        stale ||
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
          current?.key === catalogKey &&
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
          : { key: catalogKey, unavailable: next, authVersion: antigravityAuthVersion }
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
        terminalWait
      )
    }
    if (isHostModelListingWaitInFlight(listingKey)) {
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
    enabled,
    fence,
    listingKey,
    newLaunch,
    onListingLanded,
    optionCatalog,
    markPending,
    reportedUnpickedModel,
    readScope,
    rereads,
    running,
    scope,
    sessionId,
    selectedModel,
    turnWhileSaid,
    target,
    terminalWait,
    updateOptionState,
    worktree
  ])
  return { unavailable, demandModelCatalog: demand }
}
