import type { AgentSessionUnavailable } from '../../../../../../../shared/agent-session/failures/agent-session-availability'
import { useTranslate } from '@/i18n/use-translate'
import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useStructuredAgentSessionHostCapabilityState } from '@/runtime/native-chat/host-capabilities/structured-agent-session-host-capability'
import { isAgentSessionProviderSwitchReleased } from '../../../../../../../shared/agent-session/lifecycle/provider-switch/agent-session-provider-switch-release'
import type { StructuredAgentSessionWrite } from '../../structured/writes/use-structured-agent-session-mutate'
import { IDLE_PERSONAL_CHAT_SWITCH_RELEASED } from '../../../../../../../shared/agent-session/lifecycle/provider-switch/agent-session-idle-switch-release'
import { AGENT_SESSION_SWITCH_PROVIDER_CAPABILITY } from '../../../../../../../shared/agent-session/capabilities/agent-session-runtime-capabilities'
import type {
  AgentSessionPendingProviderSwitchSummary,
  AgentSessionSwitchProviderResult
} from '../../../../../../../shared/agent-session/agent-session-wire'
import type { RuntimeClientTarget } from '../../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { AgentPickerEntry } from '../../../../../../../shared/agent-launch/picker/agent-launch-picker'
import type { StructuredAgentSessionTargetSelection } from '../../../../../../../shared/agent-session/requests/structured-agent-session-send-mutation'
import {
  readNativeChatComposerDraft,
  setNativeChatComposerTargetSelection,
  subscribeToNativeChatComposerDraft
} from '../../../drafts/native-chat-composer-draft-store'
import { structuredAgentSessionDraftScopeKey } from '../../../drafts/native-chat-draft-scope'
import type { NativeChatComposerTargetSelection } from '../../../drafts/native-chat-composer-draft-storage'

export type NativeChatHarnessSwitchControl = {
  /** Currently active harness of this chat on the host. */
  activeAgent: string
  /** The pick of another agent the next send carries, or null. */
  pendingSwitch: AgentSessionPendingProviderSwitchSummary | null
  /** Effective harness displayed in the composer switcher pill. */
  selectedAgent: string
  /** True while a composer selection is being applied. */
  switching: boolean
  idleOnly?: true
  /** An owner's Bot Home: a pick while a turn runs stays staged behind it, or stops it first. */
  stagesWhenBusy?: true
  /** A turn is running now; with a staged switch the person may stop it instead of waiting. */
  turnActive?: boolean
  stopAndSwitch?: (agent: string, options?: Readonly<Record<string, string>>) => Promise<boolean>
  blockedReason?: string
  refusal?: string
  /** Worktree owning this chat; used to load multi-agent inventory only when the popover opens. */
  worktreeId?: string
  /** Execution target owning this chat; used for remote detection when no worktreeId exists. */
  target?: RuntimeClientTarget
  /** Supplied entries for fixtures/tests; production loads lazily on popover open. */
  entries?: AgentPickerEntry[]
  /** Picks the composer's agent; every later send targets it until the next pick. */
  switchTo: (
    agent: string,
    options?: Readonly<Record<string, string>>,
    modelLabel?: string
  ) => Promise<boolean>
  /** What each send carries while switching is released: the pick, or the chat's own agent. */
  targetSelection?: StructuredAgentSessionTargetSelection
  /** Set only while the pick names another agent than the chat runs. */
  pickedTargetSelection?: StructuredAgentSessionTargetSelection
  targetModelLabel?: string
  onProviderPicked?: (agent: string, unavailable?: AgentSessionUnavailable) => void
}

export function useNativeChatHarnessSwitch(args: {
  sessionId: string
  target: RuntimeClientTarget
  activeAgent: string
  pendingSwitch?: AgentSessionPendingProviderSwitchSummary | null
  fence: number | null
  worktreeId?: string
  transportEnabled: boolean
  onSwitched?: () => void
  writeIdleSwitch?: StructuredAgentSessionWrite
  stagesWhenBusy?: boolean
  busy?: boolean
}): NativeChatHarnessSwitchControl | null {
  const t = useTranslate()
  const { sessionId, target, activeAgent, worktreeId, transportEnabled } = args
  const { writeIdleSwitch, busy } = args
  const stagesWhenBusy = args.stagesWhenBusy === true
  const blockedReason =
    (busy && !stagesWhenBusy) || args.fence === null
      ? t(
          'components.native-chat.harnessSwitch.finishWorkFirst',
          'Finish the current work and clear the queue before switching agents.'
        )
      : undefined
  const idleOnly = IDLE_PERSONAL_CHAT_SWITCH_RELEASED && !!writeIdleSwitch
  const [switching, setSwitching] = useState(false)
  const inFlight = useRef(false)
  const [refusal, setRefusal] = useState<string>()
  // Pass requireCurrentContact=true so closed remote chats read existing host status with 0 probes.
  const remoteSupported =
    useStructuredAgentSessionHostCapabilityState(
      target.kind === 'local' ? null : target,
      AGENT_SESSION_SWITCH_PROVIDER_CAPABILITY,
      true
    ) === 'supported'
  const supported = target.kind === 'local' || remoteSupported
  // Why the draft: the pick must outlive remounts and restarts until a send carries it.
  const scopeKey = structuredAgentSessionDraftScopeKey(sessionId)
  // Unreleased or unsupported, nothing reads a pick, so typing never wakes this hook.
  const watchesPick = supported && isAgentSessionProviderSwitchReleased()
  const subscribe = useCallback(
    (listener: () => void) =>
      watchesPick ? subscribeToNativeChatComposerDraft(scopeKey, listener) : () => {},
    [scopeKey, watchesPick]
  )
  const picked = useSyncExternalStore(subscribe, () =>
    watchesPick ? readNativeChatComposerDraft(scopeKey).targetSelection : undefined
  )

  const stagedPending = args.pendingSwitch ?? null
  const requestSwitch = useCallback(
    async (
      agent: string,
      options: Readonly<Record<string, string>> | undefined,
      whenBusy: 'after-turn' | 'stop' | undefined
    ): Promise<boolean> => {
      if (!writeIdleSwitch) {
        return false
      }
      inFlight.current = true
      setSwitching(true)
      setRefusal(undefined)
      const method = 'agentSession.switchProvider'
      const result = await writeIdleSwitch<AgentSessionSwitchProviderResult>(method, method, {
        agent,
        idleOnly: true,
        ...(whenBusy ? { whenBusy } : {}),
        ...(options && Object.keys(options).length > 0 ? { options } : {})
      }).finally(() => {
        inFlight.current = false
        setSwitching(false)
      })
      if (result.kind === 'not-done') {
        setRefusal(result.notice)
      }
      return result.kind === 'done'
    },
    [writeIdleSwitch]
  )

  const stopAndSwitch = useCallback(
    (agent: string, options?: Readonly<Record<string, string>>): Promise<boolean> =>
      transportEnabled && !inFlight.current && stagesWhenBusy
        ? requestSwitch(agent, options, 'stop')
        : Promise.resolve(false),
    [requestSwitch, stagesWhenBusy, transportEnabled]
  )

  const switchTo = useCallback(
    async (
      agent: string,
      options?: Readonly<Record<string, string>>,
      modelLabel?: string
    ): Promise<boolean> => {
      if (idleOnly) {
        // Going back to the running agent while a switch is staged is how a person cancels it.
        const cancelsStaged = stagesWhenBusy && agent === activeAgent && stagedPending !== null
        if (
          !transportEnabled ||
          blockedReason ||
          inFlight.current ||
          (agent === activeAgent && !cancelsStaged)
        ) {
          return false
        }
        return requestSwitch(agent, options, stagesWhenBusy ? 'after-turn' : undefined)
      }
      if (!transportEnabled || !isAgentSessionProviderSwitchReleased()) {
        return false
      }
      // A pick of the chat's own agent is kept too: a card queued behind another pick must come back.
      return setNativeChatComposerTargetSelection(scopeKey, {
        agent,
        ...(options ? { options } : {}),
        ...(modelLabel ? { modelLabel } : {})
      })
    },
    [
      activeAgent,
      blockedReason,
      idleOnly,
      requestSwitch,
      scopeKey,
      stagedPending,
      stagesWhenBusy,
      transportEnabled
    ]
  )

  return useMemo(() => {
    if (idleOnly) {
      const pendingSwitch = stagesWhenBusy ? stagedPending : null
      return transportEnabled
        ? {
            activeAgent,
            selectedAgent: pendingSwitch?.agent ?? activeAgent,
            pendingSwitch,
            switching,
            idleOnly: true,
            ...(stagesWhenBusy
              ? { stagesWhenBusy: true as const, turnActive: busy, stopAndSwitch }
              : {}),
            blockedReason,
            refusal,
            target,
            worktreeId,
            switchTo
          }
        : null
    }
    if (!supported) {
      return null
    }
    // Same-agent model and effort apply live, so a pick of the running agent sends only its id.
    const current = picked && picked.agent !== activeAgent ? picked : undefined
    const released = transportEnabled && isAgentSessionProviderSwitchReleased()
    return {
      activeAgent,
      pendingSwitch: current ? pickedSwitchSummary(current) : null,
      selectedAgent: current?.agent ?? activeAgent,
      switching: false,
      target,
      ...(worktreeId ? { worktreeId } : {}),
      switchTo,
      ...(released
        ? {
            targetSelection: current ? sendableTargetSelection(current) : { agent: activeAgent }
          }
        : {}),
      ...(current
        ? {
            pickedTargetSelection: sendableTargetSelection(current),
            targetModelLabel: current.modelLabel
          }
        : {})
    }
  }, [
    idleOnly,
    stagesWhenBusy,
    stagedPending,
    stopAndSwitch,
    busy,
    blockedReason,
    refusal,
    switching,
    supported,
    activeAgent,
    picked,
    target,
    worktreeId,
    switchTo,
    transportEnabled
  ])
}

function pickedSwitchSummary(
  picked: NativeChatComposerTargetSelection
): AgentSessionPendingProviderSwitchSummary {
  const { model, effort, fastMode, serviceTier } = picked.options ?? {}
  return {
    agent: picked.agent,
    ...(model ? { model } : {}),
    ...(effort ? { effort } : {}),
    ...(fastMode ? { fastMode } : {}),
    ...(serviceTier ? { serviceTier } : {})
  }
}

function sendableTargetSelection(
  picked: NativeChatComposerTargetSelection
): StructuredAgentSessionTargetSelection {
  return {
    agent: picked.agent,
    ...(picked.options ? { options: picked.options } : {}),
    ...(picked.permissionMode ? { permissionMode: picked.permissionMode } : {})
  }
}
