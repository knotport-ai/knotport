import { useEffect, useId, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { structuredAgentLabel } from '@/lib/agent-session/launch/structured-agent-session-launch-label'
import { useAgentDetectionTargetForWorktree } from '@/lib/agent-session/launch/inventory/useAgentDetectionTarget'
import { useAgentMenuObservation } from '../../../../agent/launch-menu/use-new-tab-agent-menu-rows'
import { useAgentLaunchPickerInventory } from '../../../../agent/use-agent-launch-picker-inventory'
import { AgentPickerAgentTabs } from '../../../../agent/AgentPickerAgentTabs'
import { AgentPickerAgentList, returnToAgentRail } from '../../../../agent/AgentPickerAgentRail'
import { AgentPickerApplyFooter } from '../../../../agent/AgentPickerApplyFooter'
import { useAgentPickerDraftScope } from '../../../../agent/agent-launch-picker-drafts'
import {
  agentMenuRowReady,
  agentMenuRowSupportsChat
} from '../../../../../../../shared/agent-launch/picker/agent-launch-picker-rows'
import { isTuiAgent } from '../../../../../../../shared/agent-launch/catalog/tui-agent-config'
import type { TuiAgent } from '../../../../../../../shared/agent-launch/catalog/tui-agent'
import type { AgentPickerEntry } from '../../../../../../../shared/agent-launch/picker/agent-launch-picker'
import type {
  SessionOptionDescriptor,
  SessionOptionsCliUpdate,
  SessionOptionsSurface,
  SessionOptionValue
} from '../../../../../../../shared/native-chat/input/native-chat-session-options'
import { nativeChatSessionOptionActionLabel } from '../../../../../../../shared/native-chat/input/session-options/native-chat-session-option-labels'
import { sayNativeChatSessionOptionTranslated as say } from './native-chat-session-option-labels-text'
import { NativeChatModelCombobox } from './NativeChatModelCombobox'
import { NativeChatSessionOptionRows } from './NativeChatSessionOptionRows'
import { NativeChatSessionOptionWriteGroup } from './NativeChatSessionOptionWriteGroup'
import type { NativeChatHarnessSwitchControl } from '../structured/use-native-chat-harness-switch'
import {
  buildHarnessSwitcherChatEntries,
  isInlineHarnessOptionRow
} from './native-chat-harness-switcher-options'
import { hasVisibleSessionOptionRows } from './native-chat-effort-levels'
import { NativeChatHarnessOtherAgentSetupPane } from './NativeChatHarnessOtherAgentSetupPane'
import { NativeChatHarnessPendingSwitchBar } from './NativeChatHarnessPendingSwitchBar'
import { useStagedLiveSessionOptions } from './staged-live-session-options'

type NativeChatHarnessSwitcherPopoverProps = {
  harnessSwitch: NativeChatHarnessSwitchControl
  model: SessionOptionDescriptor
  modelReason: string | null
  options: readonly SessionOptionDescriptor[]
  previewSnapshot?: SessionOptionsSurface['previewSnapshot']
  pendingIds: ReadonlySet<string>
  cliUpdate?: SessionOptionsCliUpdate
  onSetOption: (descriptor: SessionOptionDescriptor, value: SessionOptionValue) => void
  onAction: (descriptor: SessionOptionDescriptor) => void
  onClose: () => void
  onNotePick: () => void
}

function HarnessSwitcherBody({
  entries,
  harnessSwitch,
  paneAgent,
  onSelectPane,
  model,
  modelReason,
  options,
  previewSnapshot,
  pendingIds,
  cliUpdate,
  onSetOption,
  onAction,
  onClose,
  onNotePick
}: NativeChatHarnessSwitcherPopoverProps & {
  entries: AgentPickerEntry[]
  paneAgent: TuiAgent | null
  onSelectPane: (agent: TuiAgent) => void
}): React.JSX.Element {
  const t = useTranslate()
  const panelId = useId()
  const draftScope = useAgentPickerDraftScope()
  const [footerSlot, setFooterSlot] = useState<HTMLDivElement | null>(null)
  const chatEntries = useMemo(
    () =>
      buildHarnessSwitcherChatEntries(
        entries,
        harnessSwitch.activeAgent,
        harnessSwitch.selectedAgent
      ),
    [entries, harnessSwitch.activeAgent, harnessSwitch.selectedAgent]
  )

  const activeTuiAgent = isTuiAgent(harnessSwitch.activeAgent) ? harnessSwitch.activeAgent : null
  const currentPaneAgent =
    paneAgent ??
    (isTuiAgent(harnessSwitch.selectedAgent) ? harnessSwitch.selectedAgent : activeTuiAgent)
  const paneEntry = currentPaneAgent
    ? (chatEntries.find((entry) => entry.agent === currentPaneAgent) ?? null)
    : null
  const showingLiveActive = currentPaneAgent === harnessSwitch.activeAgent || !paneEntry
  const showRail = harnessSwitch.idleOnly && chatEntries.length > 0

  const liveStaged = useStagedLiveSessionOptions({ model, options, previewSnapshot })
  const inlineOptions = liveStaged.stagedOptions.filter(isInlineHarnessOptionRow)
  const extraOptions = liveStaged.stagedOptions.filter((row) => !isInlineHarnessOptionRow(row))
  const orderedInlineOptions = [
    ...inlineOptions.filter((row) => row.category === 'thought_level'),
    ...inlineOptions.filter((row) => row.category !== 'thought_level')
  ]
  const showInlineOptionBox = hasVisibleSessionOptionRows(orderedInlineOptions)
  const activeAgentLabel = structuredAgentLabel(harnessSwitch.activeAgent)

  const hasPendingOtherAgent =
    Boolean(harnessSwitch.pendingSwitch) ||
    harnessSwitch.selectedAgent !== harnessSwitch.activeAgent
  const liveBusy = pendingIds.has(model.id) || harnessSwitch.switching
  const canApplyLive = (hasPendingOtherAgent || liveStaged.isDirty) && !liveBusy

  const applyLiveSelection = async (overrideModelValue?: string): Promise<void> => {
    onNotePick()
    harnessSwitch.onProviderPicked?.(harnessSwitch.activeAgent)
    if (hasPendingOtherAgent) {
      const accepted = await harnessSwitch.switchTo(harnessSwitch.activeAgent)
      if (!accepted && harnessSwitch.idleOnly) {
        return
      }
    }
    liveStaged.commitStaged(onSetOption, overrideModelValue)
    onClose()
  }

  return (
    <div
      className="flex max-h-(--radix-popover-content-available-height) min-h-0 flex-col"
      data-agent-launch-picker="true"
      onKeyDownCapture={returnToAgentRail}
    >
      <div
        className={
          showRail
            ? 'grid min-h-0 flex-1 grid-cols-[min(9rem,38%)_minmax(0,1fr)] grid-rows-[minmax(0,1fr)]'
            : 'scrollbar-sleek flex min-h-0 flex-1 flex-col overflow-y-auto scroll-stable'
        }
      >
        {showRail ? (
          <AgentPickerAgentList
            entries={chatEntries}
            pane={currentPaneAgent}
            named={{ currentAgent: harnessSwitch.activeAgent, panelId }}
            onSelect={onSelectPane}
          />
        ) : chatEntries.length > 0 ? (
          <AgentPickerAgentTabs
            entries={chatEntries}
            pane={currentPaneAgent}
            onSelect={onSelectPane}
          />
        ) : null}
        <div
          id={showRail ? panelId : undefined}
          role={showRail ? 'tabpanel' : undefined}
          aria-label={showRail ? (paneEntry?.label ?? activeAgentLabel) : undefined}
          className={
            showRail
              ? 'scrollbar-sleek flex min-h-0 min-w-0 flex-col overflow-y-auto'
              : 'flex min-h-0 flex-col'
          }
        >
          {showingLiveActive ? (
            <>
              {liveStaged.stagedModel.kind.type === 'select' && !liveStaged.stagedModel.action ? (
                <NativeChatModelCombobox
                  choices={liveStaged.stagedModel.kind.choices}
                  currentValue={
                    liveStaged.stagedModel.fallbackModel ?? liveStaged.stagedModel.kind.currentValue
                  }
                  readOnly={!liveStaged.stagedModel.settable}
                  readOnlyReason={modelReason}
                  busy={liveBusy}
                  onSelect={(value) => liveStaged.stageOption(model, value)}
                  onCommitSelect={(value) => void applyLiveSelection(value)}
                  cliUpdate={cliUpdate}
                  placeholder={t('agentPicker.searchAgentModels', 'Search {{agent}} models…', {
                    agent: activeAgentLabel
                  })}
                />
              ) : (
                <NativeChatSessionOptionWriteGroup
                  busy={pendingIds.has(model.id)}
                  className="flex flex-col p-1"
                >
                  {modelReason && !model.settable ? (
                    <div className="px-2 py-1 text-xs text-muted-foreground">{modelReason}</div>
                  ) : null}
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={!model.settable}
                    className="w-full justify-start"
                    onClick={() => onAction(model)}
                  >
                    {nativeChatSessionOptionActionLabel(model, say)}
                  </Button>
                </NativeChatSessionOptionWriteGroup>
              )}
              {showInlineOptionBox ? (
                <div
                  className={
                    showRail
                      ? 'shrink-0 px-2.5 pt-1 pb-2'
                      : 'flex min-h-9 min-w-0 shrink-0 items-center border-t border-border px-2.5 py-1.5'
                  }
                >
                  <div className="min-w-0 flex-1">
                    <NativeChatSessionOptionRows
                      options={orderedInlineOptions}
                      shownReason={model.settable ? null : modelReason}
                      pendingIds={pendingIds}
                      divided={false}
                      layout="inline"
                      onSet={liveStaged.stageOption}
                      onAction={onAction}
                    />
                  </div>
                </div>
              ) : null}
              {extraOptions.length > 0 ? (
                <NativeChatSessionOptionRows
                  options={extraOptions}
                  shownReason={model.settable ? null : modelReason}
                  pendingIds={pendingIds}
                  onSet={liveStaged.stageOption}
                  onAction={onAction}
                />
              ) : null}
            </>
          ) : (
            <NativeChatHarnessOtherAgentSetupPane
              key={paneEntry.agent}
              entry={paneEntry}
              draftScope={draftScope}
              pendingSwitch={
                harnessSwitch.pendingSwitch?.agent === paneEntry.agent
                  ? harnessSwitch.pendingSwitch
                  : undefined
              }
              disabled={harnessSwitch.switching || Boolean(harnessSwitch.blockedReason)}
              idleOnly={harnessSwitch.idleOnly}
              footerSlot={footerSlot}
              helperText={
                harnessSwitch.blockedReason ??
                harnessSwitch.refusal ??
                t(
                  'components.native-chat.harnessSwitch.freshSession',
                  'Continues this chat with recent context'
                )
              }
              onProviderPicked={harnessSwitch.onProviderPicked}
              onCommit={(agent, nextOptions, modelLabel) => {
                onNotePick()
                return harnessSwitch.switchTo(agent, nextOptions, modelLabel)
              }}
              onClose={onClose}
            />
          )}
        </div>
      </div>
      <NativeChatHarnessPendingSwitchBar
        harnessSwitch={harnessSwitch}
        onNotePick={onNotePick}
        onClose={onClose}
      />
      {showingLiveActive ? (
        <AgentPickerApplyFooter
          helperText={harnessSwitch.refusal ?? (model.settable ? null : modelReason)}
          canApply={canApplyLive}
          disabled={liveBusy}
          onApply={() => void applyLiveSelection()}
        />
      ) : (
        <div ref={setFooterSlot} className="shrink-0" />
      )}
    </div>
  )
}

const PREWARM_TIMEOUT_MS = 10_000

export function useHarnessSwitcherObservedEntries(
  harnessSwitch: NativeChatHarnessSwitchControl,
  paneAgent: TuiAgent | null,
  wakeOnOpen: boolean
) {
  const worktreeDetectionTarget = useAgentDetectionTargetForWorktree(
    harnessSwitch.worktreeId ?? null
  )
  const fallbackDetectionTarget = useMemo(() => {
    if (harnessSwitch.worktreeId) {
      return undefined
    }
    if (harnessSwitch.target?.kind === 'environment') {
      return { kind: 'runtime' as const, environmentId: harnessSwitch.target.environmentId }
    }
    return { kind: 'local' as const }
  }, [harnessSwitch.worktreeId, harnessSwitch.target])
  const detectionTarget = worktreeDetectionTarget ?? fallbackDetectionTarget
  const observation = useAgentMenuObservation(
    harnessSwitch.worktreeId ?? null,
    true,
    detectionTarget,
    { wakeOnOpen, cacheFirstChatRows: true }
  )
  // Filter out terminal-only rows and the active agent (whose options come from the live session)
  // before inventory acquisition so neither starts unused model-catalog jobs.
  const chatModel = useMemo(
    () =>
      observation.model.state === 'settled'
        ? {
            ...observation.model,
            rows: observation.model.rows.filter(
              (row) =>
                row.agent !== harnessSwitch.activeAgent &&
                (agentMenuRowSupportsChat(row) || row.agent === harnessSwitch.selectedAgent) &&
                (!harnessSwitch.idleOnly || agentMenuRowReady(row))
            )
          }
        : observation.model,
    [
      observation.model,
      harnessSwitch.activeAgent,
      harnessSwitch.selectedAgent,
      harnessSwitch.idleOnly
    ]
  )
  const entries = useAgentLaunchPickerInventory(
    harnessSwitch.worktreeId,
    chatModel,
    true,
    paneAgent && paneAgent !== harnessSwitch.activeAgent ? paneAgent : undefined
  )
  return { modelState: chatModel.state, entries }
}

/** Zero-DOM hover/focus prewarmer that warms agent catalogs into the bounded cache without stealing focus or leaking observers. */
export function NativeChatHarnessSwitcherPrewarm({
  harnessSwitch,
  open,
  onSettled
}: {
  harnessSwitch: NativeChatHarnessSwitchControl
  open: boolean
  onSettled: () => void
}): null {
  const { modelState, entries } = useHarnessSwitcherObservedEntries(harnessSwitch, null, false)
  const settled =
    modelState === 'settled' && entries.every((entry) => entry.catalogRead !== 'pending')
  useEffect(() => {
    if (open) {
      return
    }
    if (settled) {
      onSettled()
      return
    }
    const timer = setTimeout(onSettled, PREWARM_TIMEOUT_MS)
    return () => clearTimeout(timer)
  }, [open, settled, onSettled])
  return null
}

function ObservedHarnessSwitcherPopover(
  props: NativeChatHarnessSwitcherPopoverProps & {
    paneAgent: TuiAgent | null
    onSelectPane: (agent: TuiAgent) => void
  }
): React.JSX.Element {
  const { entries } = useHarnessSwitcherObservedEntries(props.harnessSwitch, props.paneAgent, true)
  return <HarnessSwitcherBody {...props} entries={entries} />
}

/** Mounted only while the composer model/harness popover is open so closed chats add zero overhead. */
export function NativeChatHarnessSwitcherPopover(
  props: NativeChatHarnessSwitcherPopoverProps
): React.JSX.Element {
  const rawSelected = props.harnessSwitch.pendingSwitch?.agent ?? props.harnessSwitch.selectedAgent
  const selectedTuiAgent = isTuiAgent(rawSelected) ? rawSelected : null
  const [paneAgent, setPaneAgent] = useState<TuiAgent | null>(selectedTuiAgent)
  const [seenSelected, setSeenSelected] = useState(selectedTuiAgent)
  if (selectedTuiAgent !== seenSelected) {
    setSeenSelected(selectedTuiAgent)
    setPaneAgent(selectedTuiAgent)
  }
  if (props.harnessSwitch.entries) {
    return (
      <HarnessSwitcherBody
        {...props}
        entries={props.harnessSwitch.entries}
        paneAgent={paneAgent}
        onSelectPane={setPaneAgent}
      />
    )
  }
  return (
    <ObservedHarnessSwitcherPopover {...props} paneAgent={paneAgent} onSelectPane={setPaneAgent} />
  )
}
