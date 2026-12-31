import { useRef, useState, type ReactNode, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { AgentLaunchSetupDock } from './AgentLaunchSetupDock'
import { AgentLaunchSetupModelRows } from './AgentLaunchSetupModelRows'
import { agentLaunchSetupModelRows } from './agent-launch-setup-option-rows'
import { useAgentLaunchSetupState } from './agent-launch-setup-state'
import { useSetupModelHighlight } from './use-setup-model-highlight'
import { AgentLaunchInstallPrompt } from './AgentLaunchInstallPrompt'
import { AgentLaunchSetupSearchInput } from './AgentLaunchSetupSearchInput'
import { AgentPickerCatalogStatus } from './AgentPickerCatalogStatus'
import { drivesModelList } from './agent-picker-list-keys'
import {
  AgentPickerModelCard,
  AgentPickerModelSkeleton,
  AgentPickerSearchRow
} from './AgentPickerModelCard'
import {
  AgentPickerSearchResults,
  agentLaunchSetupSearchResults,
  type AgentLaunchSetupSearch
} from './agent-picker-search-rows'
import { Command, CommandList, CommandEmpty, CommandGroup } from '@/components/ui/command'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { isScreenSubmitShortcut } from '@/lib/keyboard/screen-submit-shortcut'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import {
  AgentLaunchSetupPanelBottom,
  type AgentLaunchSetupFooterHandle
} from './AgentLaunchSetupFooter'
import {
  NativeChatSessionOptionChips,
  NativeChatSessionOptionRows
} from '../native-chat/session/options/controls/NativeChatSessionOptionRows'
import type { AgentPickerApplyFooterProps } from './AgentPickerApplyFooter'
import {
  acceptAgentPickerArguments,
  applyAgentPickerEdit,
  type AgentPickerEdit
} from '../../../../shared/agent-launch/picker/agent-launch-picker-edits'
import { agentPickerCatalogAuthoritative } from '../../../../shared/agent-launch/picker/agent-launch-picker-authority'
import type {
  SessionOptionDescriptor,
  SessionOptionValue
} from '../../../../shared/native-chat/input/native-chat-session-options'
import type {
  AgentPickerDraft,
  AgentPickerEntry,
  AgentPickerSurface
} from '../../../../shared/agent-launch/picker/agent-launch-picker'

export type AgentLaunchSetupPanelProps = {
  entry: AgentPickerEntry
  draft: AgentPickerDraft
  getDraft: () => AgentPickerDraft | undefined
  mode?: 'launch' | 'select'
  disabled?: boolean
  autoFocus?: boolean
  terminalBlocked?: boolean
  onDraftChange: (draft: AgentPickerDraft, edit: AgentPickerEdit['kind']) => void
  onUse: (draft: AgentPickerDraft) => boolean | void | Promise<boolean>
  onPickModel?: (draft: AgentPickerDraft, close: boolean) => void
  showCurrentModel?: boolean
  searchInputRef?: Ref<HTMLInputElement>
  initialQuery?: string
  search?: AgentLaunchSetupSearch
  searchPlaceholder?: string
  composerMenu?: boolean
  children?: ReactNode
  /** The picker holds one height and the card takes what is left, rather than seven rows. */
  fill?: boolean
  /** Puts the search and models beside the picker's rail, and the effort slider in its slot there. */
  frame?: (pane: ReactNode) => ReactNode
  dockSlot?: HTMLElement | null
  applyFooter?: AgentPickerApplyFooterProps
}

const noop = () => {}
const unframed = (pane: ReactNode) => pane
const NOTHING_PENDING: ReadonlySet<string> = new Set()
const NO_OPTIONS: readonly SessionOptionDescriptor[] = []

export function AgentLaunchSetupPanel({
  entry,
  draft,
  getDraft,
  mode = 'launch',
  disabled,
  autoFocus = true,
  terminalBlocked,
  onDraftChange,
  onUse,
  onPickModel,
  showCurrentModel = true,
  searchInputRef,
  initialQuery = '',
  search,
  searchPlaceholder,
  composerMenu,
  children,
  fill = false,
  frame = unframed,
  dockSlot,
  applyFooter
}: AgentLaunchSetupPanelProps) {
  const t = useTranslate()
  const footer = useRef<AgentLaunchSetupFooterHandle>(null)
  const enterPick = useRef(false)
  const takeEnterPick = () => {
    const close = enterPick.current
    enterPick.current = false
    return close
  }
  const editDraft = (edit: AgentPickerEdit) => {
    const current = getDraft()
    if (current) {
      onDraftChange(applyAgentPickerEdit(entry, current, edit), edit.kind)
    }
  }
  const pickModel = (edit: AgentPickerEdit, close = takeEnterPick()) => {
    const current = getDraft()
    if (current && onPickModel) {
      onPickModel(applyAgentPickerEdit(entry, current, edit), close)
    } else {
      editDraft(edit)
    }
  }
  const [modelQuery, setModelQuery] = useState(initialQuery)
  const state = useAgentLaunchSetupState(entry, draft, disabled)
  const { models, currentModel, hasModels, catalogPending, catalogLoading, catalogMessage } = state
  const { modelInArguments } = state
  const installed = entry.surfaces.length > 0
  const offerDefault =
    Boolean(composerMenu) &&
    !hasModels &&
    !catalogPending &&
    entry.catalogRead !== 'pending' &&
    entry.catalogRead !== 'failed' &&
    !entry.catalog.listingInProgress &&
    !entry.catalog.unavailable &&
    entry.textGeneration?.defaultLabel === undefined
  const { searching, results, agents, choices, matchingChoices, start } =
    agentLaunchSetupSearchResults(search, modelQuery)
  const choiceList = useRef<HTMLDivElement>(null)
  const modelRows = agentLaunchSetupModelRows(
    searching ? [] : models,
    offerDefault ? undefined : currentModel,
    modelQuery,
    modelInArguments
  )
  const modelList = useRef<HTMLDivElement>(null)
  const highlight = useSetupModelHighlight(
    modelList,
    searching ? start : modelRows.start,
    searching ? '' : modelQuery,
    models.length,
    searching
  )
  const commitSurface = (surface: AgentPickerSurface, edit?: AgentPickerEdit) => {
    takeEnterPick()
    if (mode === 'launch') {
      return footer.current?.launch(surface)
    }
    const current = getDraft()
    const next = current && (edit ? applyAgentPickerEdit(entry, current, edit) : current)
    return next ? onUse({ ...acceptAgentPickerArguments(entry, next), surface }) : false
  }
  const submitDefault = () => {
    if (applyFooter) {
      if (applyFooter.canApply && !applyFooter.disabled) {
        applyFooter.onApply()
      }
    } else {
      commitSurface(entry.defaultSurface)
    }
  }
  const focusSearch = () =>
    (
      modelList.current?.querySelector<HTMLElement>('[cmdk-input]') ??
      modelList.current
        ?.closest('[data-agent-launch-picker]')
        ?.querySelector<HTMLElement>('[cmdk-input]')
    )?.focus({ preventScroll: true })
  const searchInput = (
    <AgentLaunchSetupSearchInput
      entry={entry}
      inputRef={searchInputRef}
      autoFocus={autoFocus}
      disabled={!search && state.modelDisabled}
      catalogPending={catalogPending}
      value={modelQuery}
      onValueChange={setModelQuery}
      searchAllAgents={Boolean(search)}
      placeholder={searchPlaceholder}
    />
  )
  // The levels and modes of the model shown; a search over every agent shows none.
  const shownOptions = installed && !searching ? state.optionRows : NO_OPTIONS
  const setOption = (option: SessionOptionDescriptor, value: SessionOptionValue) => {
    if (entry.textGeneration && value === 'arguments') {
      return
    }
    editDraft(
      option.id === 'fastMode' || option.id === 'serviceTier'
        ? { kind: 'speed', key: option.id, value: String(value), model: currentModel }
        : { kind: 'choice', patch: { options: { [option.id]: String(value) } } }
    )
  }
  const optionParts = { options: shownOptions, pendingIds: NOTHING_PENDING, onSet: setOption }
  const dock = (
    <AgentLaunchSetupDock
      {...{ entry, draft, disabled, optionParts }}
      shown={installed && !searching}
      loading={catalogLoading}
      onEdit={editDraft}
    />
  )
  const noModelsLabel = t('agentPicker.noModels', 'No models match your search.')
  return (
    <div
      className={cn(
        'flex w-full flex-col',
        fill ? 'flex-1' : frame === unframed ? 'min-h-0' : 'shrink-0'
      )}
      data-agent-launch-setup=""
      onKeyDownCapture={(event) => {
        if (isScreenSubmitShortcut(event)) {
          event.preventDefault()
          event.stopPropagation()
          const alternate = entry.surfaces.find((surface) => surface !== entry.defaultSurface)
          if (!composerMenu && alternate && !disabled && !event.repeat) {
            commitSurface(alternate)
          }
        }
      }}
      onKeyDown={(event) => {
        highlight.endKey()
        event.stopPropagation()
        if (
          !composerMenu &&
          !disabled &&
          !isImeOwnedKeyboardEvent(event) &&
          event.key === 'Enter' &&
          (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement)
        ) {
          event.preventDefault()
          submitDefault()
        }
      }}
    >
      {frame(
        <Command
          surface="inline"
          density="model"
          shouldFilter={!search}
          ref={modelList}
          className={
            fill || frame !== unframed
              ? 'h-auto min-h-0 flex-1'
              : // The search and seven models; in less room, four and whatever option rows there are.
                'h-[min(19.25rem,calc(50vh+3rem))] min-h-min'
          }
          {...highlight.command}
          onPointerDownCapture={() => {
            enterPick.current = false
          }}
          onKeyDownCapture={(event) => {
            const enter = event.key === 'Enter' && drivesModelList(event.target)
            enterPick.current =
              mode === 'select' && !applyFooter && enter && !isImeOwnedKeyboardEvent(event)
            if (
              !disabled &&
              installed &&
              !searching &&
              !isImeOwnedKeyboardEvent(event) &&
              enter &&
              event.currentTarget.querySelector(
                '[cmdk-item][data-selected="true"][data-current="true"]'
              )
            ) {
              event.preventDefault()
              event.stopPropagation()
              submitDefault()
            }
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' && !searching && choices.length) {
              const items = event.currentTarget.querySelectorAll(
                '[cmdk-item]:not([data-disabled="true"])'
              )
              const selected = event.currentTarget.querySelector(
                '[cmdk-item][data-selected="true"]'
              )
              if (!items.length || selected === [...items].at(-1)) {
                event.preventDefault()
                choiceList.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus()
                return
              }
            }
            highlight.onKeyDown(event)
            if (event.key === 'Enter') {
              event.stopPropagation()
            }
          }}
        >
          <AgentPickerSearchRow>{searchInput}</AgentPickerSearchRow>
          <AgentPickerModelCard
            title={searching ? t('agentPicker.allAgents', 'All agents') : entry.label}
            count={searching ? results.length : models.filter((model) => !model.hidden).length}
            loading={catalogLoading && !searching}
            actions={<NativeChatSessionOptionChips {...optionParts} onAction={noop} />}
            rows={
              <NativeChatSessionOptionRows {...optionParts} shownReason={null} onAction={noop} />
            }
          >
            {!installed && !searching ? (
              <AgentLaunchInstallPrompt entry={entry} />
            ) : (
              <CommandList
                className="max-h-none min-h-0 flex-1 scroll-py-0"
                data-focus-behavior="page"
              >
                {catalogPending && !searching ? <AgentPickerModelSkeleton /> : null}
                {catalogMessage && !searching && !offerDefault ? (
                  <AgentPickerCatalogStatus
                    entry={entry}
                    message={catalogMessage}
                    retryable={state.catalogRetryable}
                  />
                ) : null}
                {searching && !results.length && !agents.length && !matchingChoices.length ? (
                  <div className="flex h-9 items-center px-2.5 text-xs text-muted-foreground">
                    {noModelsLabel}
                  </div>
                ) : null}
                {!search &&
                modelQuery &&
                (offerDefault || (hasModels && agentPickerCatalogAuthoritative(entry))) ? (
                  <CommandEmpty>{noModelsLabel}</CommandEmpty>
                ) : null}
                <CommandGroup>
                  {searching ? (
                    <AgentPickerSearchResults
                      agents={agents}
                      results={results}
                      choices={matchingChoices}
                      current={search?.current}
                      disabled={disabled}
                      query={modelQuery}
                      onPick={(setup) => {
                        const close = takeEnterPick()
                        if (applyFooter && !close) {
                          setModelQuery('')
                        }
                        search?.onPick(setup, close)
                      }}
                      onPickAgent={(candidate) => {
                        const close = takeEnterPick()
                        if (applyFooter && !close) {
                          setModelQuery('')
                        }
                        search?.onPickAgent(candidate, close)
                      }}
                    />
                  ) : (
                    <AgentLaunchSetupModelRows
                      entry={entry}
                      rows={modelRows.rows}
                      details={modelRows.details}
                      offerDefault={offerDefault}
                      currentModel={currentModel}
                      showCurrentModel={showCurrentModel}
                      modelInArguments={modelInArguments}
                      disabled={state.modelDisabled}
                      onPick={pickModel}
                    />
                  )}
                </CommandGroup>
              </CommandList>
            )}
          </AgentPickerModelCard>
        </Command>
      )}
      {frame === unframed ? dock : dockSlot ? createPortal(dock, dockSlot) : null}
      <AgentLaunchSetupPanelBottom
        mode={mode}
        entry={entry}
        getDraft={getDraft}
        installed={installed}
        searching={searching}
        disabled={disabled}
        terminalBlocked={terminalBlocked}
        choices={choices}
        choiceListRef={choiceList}
        footerRef={footer}
        applyFooter={applyFooter}
        onUse={onUse}
        onFocusSearch={focusSearch}
      >
        {children}
      </AgentLaunchSetupPanelBottom>
    </div>
  )
}
