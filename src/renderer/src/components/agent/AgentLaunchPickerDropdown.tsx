import { useRef, useState, type ReactNode, type Ref } from 'react'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { AgentLaunchSetupPanel } from './AgentLaunchSetupPanel'
import { AgentLaunchOpenAs } from './AgentLaunchOpenAs'
import {
  AGENT_PICKER_FOOTER_ROW_HEIGHT,
  agentPickerBodyHeight,
  AgentPickerBlankTerminalPane,
  AgentPickerColumns,
  returnToAgentRail,
  useAgentPickerRailPane,
  type AgentPickerAgentRailProps
} from './AgentPickerAgentRail'
import { AgentPickerChoiceRows, type AgentPickerChoice } from './agent-picker-search-rows'
import { useAgentPickerSetup } from './agent-launch-picker-drafts'
import { useRetiredAgentPickerDrafts } from './AgentLaunchPickerMenu'
import {
  acceptAgentPickerArguments,
  applyAgentPickerEdit
} from '../../../../shared/agent-launch/picker/agent-launch-picker-edits'
import { currentAgentPickerDraft } from '../../../../shared/agent-launch/picker/agent-launch-picker-authority'
import type { AgentPickerSetup } from '../../../../shared/agent-launch/picker/agent-launch-picker-search'
import {
  agentPickerDraft,
  type AgentPickerDraft,
  type AgentPickerDraftOwner,
  type AgentPickerEntry,
  type AgentPickerSurface
} from '../../../../shared/agent-launch/picker/agent-launch-picker'

type Agent = AgentPickerEntry['agent']

export type AgentLaunchPickerDropdownPick = (
  agent: Agent,
  draft?: AgentPickerDraft,
  entry?: AgentPickerEntry,
  surface?: AgentPickerSurface,
  permissionPicked?: boolean
) => void

type AgentLaunchPickerDropdownProps = {
  entries: AgentPickerEntry[]
  agent: Agent | null
  uncommittedAgent?: boolean
  value?: AgentPickerDraft
  draftForEntry?: (entry: AgentPickerEntry) => AgentPickerDraft
  draftScope: AgentPickerDraftOwner
  disabled?: boolean
  selectAgentOnTab?: boolean
  initialQuery?: string
  searchInputRef?: Ref<HTMLInputElement>
  defaultAgent?: Agent | 'blank' | null
  onSetDefault?: (agent: Agent) => void
  onPaneChange: (agent: Agent) => void
  onPick: AgentLaunchPickerDropdownPick
  onClose: () => void
  choices?: readonly AgentPickerChoice[]
  blankTerminal?: AgentPickerChoice
}

export function AgentLaunchPickerDropdown(props: AgentLaunchPickerDropdownProps) {
  const t = useTranslate()
  const { entries, agent, draftScope, onPaneChange, blankTerminal } = props
  const underChoices = props.choices?.filter((choice) => !choice.leading)
  const leadingRows = useRef<HTMLDivElement>(null)
  useRetiredAgentPickerDrafts(entries, draftScope, 'select')
  const [paneAgent, setPaneAgent] = useState(agent)
  const railPane = useAgentPickerRailPane()
  const [terminalPane, setTerminalPane] = useState(
    () => Boolean(blankTerminal) && agent === null && !props.initialQuery
  )
  const [switched, setSwitched] = useState(false)
  // Picking an agent during a search shows it afresh, so the search ends even on the same agent.
  const [visit, setVisit] = useState(0)
  const [stagedSeeds, setStagedSeeds] = useState<Partial<Record<Agent, AgentPickerDraft>>>({})
  const pane =
    entries.find((entry) => entry.agent === paneAgent) ??
    entries.find((entry) => entry.agent === agent) ??
    entries.find((entry) => entry.surfaces.length > 0) ??
    entries[0]
  const stageModel = (draft: AgentPickerDraft) => {
    setStagedSeeds((prev) => ({ ...prev, [draft.agent]: draft }))
  }
  const showPane = (next: Agent) => {
    setPaneAgent(next)
    setSwitched(true)
    onPaneChange(next)
  }
  if (!pane) {
    if (!props.selectAgentOnTab) {
      return null
    }
    return props.choices?.length ? (
      props.choices.map((choice) => (
        <DropdownMenuItem key={choice.id} onSelect={choice.onSelect}>
          {choice.icon}
          {choice.label}
        </DropdownMenuItem>
      ))
    ) : (
      <DropdownMenuItem disabled>
        {t('auto.components.tab.bar.QuickLaunchButton.e518f544b1', 'No agents detected')}
      </DropdownMenuItem>
    )
  }
  // Only a model staged in this pane takes the check from Chat default. Browsing isn't a pick.
  const stagedSeed = stagedSeeds[pane.agent]
  const leadingChoices = props.choices
    ?.filter((choice) => choice.leading)
    .map((choice) => (stagedSeed && choice.checked ? { ...choice, checked: false } : choice))
  const rail: AgentPickerAgentRailProps = {
    entries,
    pane: terminalPane ? null : pane.agent,
    blankTerminal,
    defaultAgent: props.defaultAgent,
    onSetDefault: props.onSetDefault,
    currentAgent: props.uncommittedAgent ? null : agent,
    onSelect: (next) => {
      setTerminalPane(false)
      setVisit(visit + 1)
      showPane(next)
    },
    onLeaveUp: leadingChoices?.length
      ? () =>
          [...(leadingRows.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? [])]
            .at(-1)
            ?.focus()
      : undefined
  }
  const permissions = entries.some((entry) => entry.keptSetup?.permissions)
  return (
    <div
      className="scrollbar-sleek flex min-h-0 flex-col overflow-x-hidden overflow-y-auto"
      style={{
        height: agentPickerBodyHeight({
          agents: entries.length,
          blankTerminal: Boolean(blankTerminal),
          permissions,
          footerPx: AGENT_PICKER_FOOTER_ROW_HEIGHT * (1 + (props.choices?.length ?? 0))
        })
      }}
      data-agent-launch-picker="true"
      onKeyDownCapture={returnToAgentRail}
    >
      {leadingChoices?.length ? (
        <AgentPickerChoiceRows
          ref={leadingRows}
          top
          choices={leadingChoices}
          disabled={props.disabled}
          onLeaveDown={() =>
            leadingRows.current?.parentElement
              ?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
              ?.focus()
          }
        />
      ) : null}
      <AgentPickerColumns {...rail}>
        <div ref={railPane.paneRef} className="flex min-h-0 flex-1 flex-col" />
        {terminalPane && blankTerminal ? null : (
          <div
            ref={railPane.dockRef}
            className={cn('flex shrink-0 flex-col', permissions ? 'min-h-29' : 'min-h-20')}
          />
        )}
      </AgentPickerColumns>
      {terminalPane && blankTerminal ? (
        railPane.frame(
          <AgentPickerBlankTerminalPane
            label={blankTerminal.label}
            disabled={props.disabled}
            onClose={props.onClose}
          />
        )
      ) : (
        <AgentLaunchPickerPane
          key={`${pane.agent}:${visit}`}
          {...props}
          choices={underChoices}
          leadingChoices={leadingChoices}
          initialQuery={switched ? '' : props.initialQuery}
          entry={pane}
          stagedSeed={stagedSeed}
          onShowAgent={showPane}
          onStageModel={stageModel}
          frame={railPane.frame}
          dockSlot={railPane.dockSlot}
        />
      )}
    </div>
  )
}

function AgentLaunchPickerPane({
  entry,
  entries,
  agent,
  uncommittedAgent,
  value,
  draftForEntry,
  draftScope,
  disabled,
  selectAgentOnTab,
  initialQuery,
  searchInputRef,
  choices,
  leadingChoices,
  blankTerminal,
  stagedSeed,
  onPick,
  onClose,
  onShowAgent,
  onStageModel,
  frame,
  dockSlot
}: AgentLaunchPickerDropdownProps & {
  leadingChoices?: readonly AgentPickerChoice[]
  entry: AgentPickerEntry
  stagedSeed?: AgentPickerDraft
  onStageModel: (draft: AgentPickerDraft) => void
  onShowAgent: (agent: Agent) => void
  frame: (pane: ReactNode) => ReactNode
  dockSlot: HTMLElement | null
}) {
  const committedAgent = uncommittedAgent ? null : agent
  const selected = value?.agent === entry.agent ? value : undefined
  const source = draftForEntry?.(entry)
  const setup = useAgentPickerSetup({
    entry,
    initial: source ?? selected,
    seed: stagedSeed ?? selected ?? source,
    surface: selected?.surface,
    draftScope,
    mode: 'select',
    open: true
  })
  const usesApplyFooter = Boolean(selectAgentOnTab || entry.textGeneration)
  const [permissionPicked, setPermissionPicked] = useState(false)
  const commit = (close: boolean, surface?: AgentPickerSurface) => {
    const draft = setup.getDraft()
    if (!draft) {
      return
    }
    const accepted = acceptAgentPickerArguments(entry, draft)
    const picked = surface ? { ...accepted, surface } : accepted
    if (!setup.accept(picked, !close)) {
      return
    }
    onPick(entry.agent, picked, entry, surface, permissionPicked)
    if (close) {
      onClose()
    }
  }
  const pickModel = (draft: AgentPickerDraft, close: boolean) => {
    setup.change(draft)
    if (close) {
      commit(true, usesApplyFooter ? undefined : entry.defaultSurface)
    } else if (uncommittedAgent) {
      onStageModel(draft)
    }
  }
  const pickSearchResult = (result: AgentPickerSetup, close: boolean) => {
    const edit = { kind: 'choice' as const, patch: result.choices }
    if (result.entry.agent === entry.agent) {
      const draft = setup.getDraft()
      if (draft) {
        pickModel(applyAgentPickerEdit(entry, draft, edit), close)
      }
      return
    }
    const other = result.entry
    const base =
      (value?.agent === other.agent ? value : undefined) ??
      draftForEntry?.(other) ??
      agentPickerDraft(other)
    const edited = applyAgentPickerEdit(other, base, edit)
    if (close) {
      const surface = usesApplyFooter ? undefined : other.defaultSurface
      onPick(other.agent, surface ? { ...edited, surface } : edited, other, surface)
      onClose()
    } else {
      onStageModel(edited)
      onShowAgent(other.agent)
    }
  }
  const pickAgent = (picked: AgentPickerEntry, close: boolean) => {
    if (close) {
      const held = value?.agent === picked.agent ? value : undefined
      if (held) {
        onPick(picked.agent, held, picked)
      } else {
        const row = picked.rows.find((candidate) =>
          picked.defaultSurface === 'chat'
            ? candidate.kind === 'chat'
            : candidate.kind === 'terminal' || candidate.kind === 'cli'
        )
        onPick(
          picked.agent,
          undefined,
          undefined,
          picked.agent !== agent && row?.kind === 'chat' ? 'chat' : undefined
        )
      }
      onClose()
    } else {
      onShowAgent(picked.agent)
    }
  }
  if (!setup.ready) {
    return frame(null)
  }
  const baselineRaw =
    (committedAgent === entry.agent ? selected : undefined) ?? source ?? agentPickerDraft(entry)
  const baseline = currentAgentPickerDraft(
    entry,
    selected?.surface ? { ...baselineRaw, surface: selected.surface } : baselineRaw
  )
  const stagedAccepted = acceptAgentPickerArguments(entry, setup.draft)
  const baselineAccepted = acceptAgentPickerArguments(entry, baseline)
  const isDirty =
    committedAgent !== entry.agent ||
    permissionPicked ||
    Boolean(entry.textGeneration && setup.draft.textChanges?.length) ||
    (stagedAccepted.arguments ?? '') !== (baselineAccepted.arguments ?? '') ||
    JSON.stringify(stagedAccepted.delegated ?? []) !==
      JSON.stringify(baselineAccepted.delegated ?? []) ||
    JSON.stringify(stagedAccepted.choices) !== JSON.stringify(baselineAccepted.choices)
  const currentAgent = stagedSeed ? entry.agent : committedAgent
  const currentDraft = currentAgent === entry.agent ? setup.draft : value
  const currentModel =
    currentDraft?.agent === currentAgent ? currentDraft?.choices.model : undefined
  return (
    <AgentLaunchSetupPanel
      entry={entry}
      mode="select"
      draft={setup.draft}
      getDraft={setup.getDraft}
      disabled={disabled}
      autoFocus={false}
      initialQuery={initialQuery}
      searchInputRef={searchInputRef}
      frame={frame}
      dockSlot={dockSlot}
      search={{
        entries,
        current: currentAgent ? { agent: currentAgent, model: currentModel } : undefined,
        onPick: pickSearchResult,
        onPickAgent: pickAgent,
        choices,
        searchChoices: [...(leadingChoices ?? []), ...(blankTerminal ? [blankTerminal] : [])]
      }}
      onDraftChange={(draft, edit) => {
        if (
          edit === 'permission' ||
          setup.getDraft()?.choices.permissionMode !== draft.choices.permissionMode
        ) {
          setPermissionPicked(true)
        }
        setup.change(draft)
      }}
      showCurrentModel={!uncommittedAgent || Boolean(stagedSeed)}
      onPickModel={pickModel}
      onUse={(draft) => commit(true, usesApplyFooter ? undefined : draft.surface)}
      applyFooter={
        usesApplyFooter
          ? {
              canApply: isDirty,
              disabled: Boolean(disabled) || entry.surfaces.length === 0,
              onApply: () => commit(true)
            }
          : undefined
      }
    >
      {usesApplyFooter ? null : (
        <AgentLaunchOpenAs
          entry={entry}
          disabled={disabled}
          onChoose={(surface) => commit(true, surface)}
        />
      )}
    </AgentLaunchSetupPanel>
  )
}
