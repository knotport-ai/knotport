import type { NativeChatHarnessSwitchControl } from '../structured/use-native-chat-harness-switch'
import { useMemo } from 'react'
import { createPortal } from 'react-dom'
import { AgentLaunchSetupPanel } from '../../../../agent/AgentLaunchSetupPanel'
import {
  AgentPickerApplyFooter,
  type AgentPickerApplyFooterProps
} from '../../../../agent/AgentPickerApplyFooter'
import { useAgentPickerSetup } from '../../../../agent/agent-launch-picker-drafts'
import type { TuiAgent } from '../../../../../../../shared/agent-launch/catalog/tui-agent'
import type {
  AgentPickerDraft,
  AgentPickerDraftOwner,
  AgentPickerEntry
} from '../../../../../../../shared/agent-launch/picker/agent-launch-picker'
import { agentPickerEffectiveChoices } from '../../../../../../../shared/agent-launch/picker/agent-launch-picker-effective-choices'
import type { AgentSessionPendingProviderSwitchSummary } from '../../../../../../../shared/agent-session/agent-session-wire'
import {
  pendingDraftForEntry,
  switchOptionsFromChoices,
  switchModelLabel
} from './native-chat-harness-switcher-options'

function committedPendingOptions(
  pendingSwitch: AgentSessionPendingProviderSwitchSummary
): Record<string, string> | undefined {
  const { model, effort, fastMode, serviceTier } = pendingSwitch
  const options = {
    ...(model ? { model } : {}),
    ...(effort ? { effort } : {}),
    ...(fastMode ? { fastMode } : {}),
    ...(serviceTier ? { serviceTier } : {})
  }
  return Object.keys(options).length > 0 ? options : undefined
}

/** Setup for an agent the chat doesn't run: stages edits until Apply commits and closes. */
export function NativeChatHarnessOtherAgentSetupPane({
  entry,
  draftScope,
  pendingSwitch,
  disabled,
  idleOnly,
  footer,
  footerSlot,
  onCommit,
  onProviderPicked,
  onClose
}: {
  entry: AgentPickerEntry
  draftScope: AgentPickerDraftOwner
  pendingSwitch: AgentSessionPendingProviderSwitchSummary | undefined
  disabled: boolean
  idleOnly?: true
  footer: Pick<AgentPickerApplyFooterProps, 'helperText' | 'live' | 'actions'>
  /** Where Apply goes: the picker's one bottom row. */
  footerSlot: HTMLElement | null
  onCommit: (
    agent: TuiAgent,
    options: Record<string, string> | undefined,
    modelLabel?: string
  ) => Promise<boolean>
  onProviderPicked?: NativeChatHarnessSwitchControl['onProviderPicked']
  onClose: () => void
}): React.JSX.Element {
  const seed = useMemo(() => pendingDraftForEntry(entry, pendingSwitch), [entry, pendingSwitch])
  const setup = useAgentPickerSetup({
    entry,
    initial: seed,
    seed,
    surface: 'chat',
    draftScope,
    mode: 'select',
    open: true
  })
  const canUseChat = entry.surfaces.includes('chat')
  const stagedChatDraft: AgentPickerDraft = { ...setup.draft, surface: 'chat' }
  const effective = agentPickerEffectiveChoices(entry, stagedChatDraft)
  const nextOptions = switchOptionsFromChoices(effective)
  const canApply =
    setup.ready &&
    canUseChat &&
    (pendingSwitch === undefined ||
      JSON.stringify(nextOptions ?? {}) !==
        JSON.stringify(committedPendingOptions(pendingSwitch) ?? {}))

  const commitDraft = (draft: AgentPickerDraft, close: boolean): void => {
    const chatDraft: AgentPickerDraft = { ...draft, surface: 'chat' }
    if (!setup.accept(chatDraft, !close)) {
      return
    }
    onProviderPicked?.(entry.agent, entry.catalog.unavailable)
    if (entry.catalog.unavailable?.reason === 'notSignedIn') {
      onClose()
      return
    }
    const committedEffective = agentPickerEffectiveChoices(entry, chatDraft)
    void onCommit(
      entry.agent,
      switchOptionsFromChoices(committedEffective),
      switchModelLabel(entry, committedEffective)
    ).then((accepted) => {
      // A refused pick keeps the picker open, so the user never sends believing it took.
      if (accepted && close) {
        onClose()
      }
    })
  }

  const handleApply = (): void => {
    const current = setup.getDraft()
    if (current && canApply && !disabled) {
      commitDraft(current, true)
    }
  }

  const footerNode = (
    <AgentPickerApplyFooter
      {...footer}
      canApply={canApply}
      disabled={disabled || !canUseChat}
      onApply={handleApply}
    />
  )

  return (
    <>
      <AgentLaunchSetupPanel
        entry={entry}
        mode="select"
        draft={setup.draft}
        getDraft={setup.getDraft}
        // Until its saved setup is read the pane keeps its shape and takes no input.
        disabled={disabled || !setup.ready}
        fill
        autoFocus={!idleOnly}
        showCurrentModel
        composerMenu={idleOnly}
        onDraftChange={(next) => {
          setup.change(next)
        }}
        onPickModel={(next, close) => {
          setup.change(next)
          if (close && canUseChat && !disabled) {
            commitDraft(next, true)
          }
        }}
        onUse={(next) => {
          if (canApply && !disabled) {
            commitDraft(next, true)
            return true
          }
          return false
        }}
      />
      {footerSlot ? createPortal(footerNode, footerSlot) : null}
    </>
  )
}
