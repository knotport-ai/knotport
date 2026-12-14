import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type MutableRefObject
} from 'react'
import type { AgentSessionUnavailable } from '../../../../../../../shared/agent-session/failures/agent-session-availability'
import type { AgentSessionModelCatalogResult } from '../../../../../../../shared/agent-session/agent-session-wire'
import type { AgentType } from '../../../../../../../shared/agent-status/contracts/agent-status-types'
import type { AgentSessionOptionCatalog } from '../../../../../../../shared/agent-session/options/catalog-providers/agent-session-option-catalog-types'
import type { StructuredAgentSessionOptionState } from '../../../../../../../shared/agent-session/options/structured-agent-session-options'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import {
  claudeTerminalLoginContext,
  useClaudeTerminalLoginReturn
} from '../../../host-access/claude-terminal-login-return'
import type { StructuredAgentModelCatalogScope } from '../../../../../../../shared/agent-session/options/reconciliation/structured-agent-session-catalog-scope'
import type { keepVerifiedActiveCatalog } from './use-active-model-catalog-scope'
import {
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
import { usesModelSpecificAcpEfforts } from '../../../../../../../shared/agent-session/options/model-catalog/agent-model-catalog-ownership'
import { AGENT_SESSION_MODEL_EFFORT_DISCOVERY_CAPABILITY } from '../../../../../../../shared/agent-session/capabilities/structured-agent-session-surface-capabilities'
const subscribeToNothing = (): (() => void) => () => {}
export type CatalogUpgradeInput = {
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
}
export function useModelCatalogDemandState(args: CatalogUpgradeInput) {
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
  const claude = agent === 'claude'
  const { catalogScope, scope, readScope, terminalWait } = useActiveModelCatalogScope({
    codex: agent === 'codex',
    claude,
    enabled,
    target,
    sessionKey: waitKey,
    fence,
    pinned: running
  })
  const catalogKey =
    catalogScope?.request ?? (claude ? JSON.stringify([waitKey, fence, running, scope]) : waitKey)
  type Relist = { key: string; revision: number; foreground?: AbortSignal }
  const nextRelist = useRef<Relist | null>(null)
  const sentRelist = useRef<number | null>(null)
  const [relist, setRelist] = useState<Relist | null>(null)
  const relistRevision = relist?.key === catalogKey ? relist.revision : undefined
  const foregroundRelist = relistRevision !== undefined ? relist?.foreground : undefined
  const requestRelist = useCallback(
    (foreground?: AbortSignal) => {
      const request = {
        key: catalogKey,
        revision: (nextRelist.current?.revision ?? 0) + 1,
        foreground
      }
      nextRelist.current = request
      setRelist(request)
    },
    [catalogKey]
  )
  const forceClaude = useCallback(() => requestRelist(), [requestRelist])
  const listingKey = foregroundRelist
    ? JSON.stringify([catalogKey, 'foreground', relistRevision])
    : terminalWait
      ? `${catalogKey}\u0000completion`
      : relistRevision === undefined
        ? catalogKey
        : JSON.stringify([catalogKey, relistRevision])
  const verdictKey = claude ? listingKey : catalogKey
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
    verdict?.key === verdictKey &&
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
  const demandModelCatalog = useCallback(
    (ifStale?: true, foreground?: AbortSignal) => {
      if (foreground && target.kind === 'local' && !newLaunch) {
        requestRelist(foreground)
      } else if (claude && !ifStale) {
        forceClaude()
      } else {
        demand(ifStale)
      }
    },
    [claude, demand, forceClaude, newLaunch, requestRelist, target.kind]
  )
  const [loginReturn, setLoginReturn] = useClaudeTerminalLoginReturn(agent)
  useEffect(() => {
    if (claude && enabled && loginReturn !== null) {
      setLoginReturn(null)
      if (loginReturn === claudeTerminalLoginContext(target, sessionId, readScope())) {
        forceClaude()
      }
    }
  }, [claude, enabled, forceClaude, loginReturn, readScope, sessionId, setLoginReturn, target])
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
    if (!enabled || !said) {
      return
    }
    const onFocus = claude && unavailable?.reason === 'notSignedIn' ? forceClaude : recheck
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [claude, enabled, forceClaude, said, recheck, unavailable?.reason])
  return {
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
  }
}
