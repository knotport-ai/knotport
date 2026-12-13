import { useRef, useState, type ReactNode, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { AgentLaunchTextModelDefault } from './AgentLaunchTextModelDefault'
import { AgentPickerModelRow } from './AgentPickerModelRow'
import { agentLaunchSetupModelRows } from './agent-launch-setup-option-rows'
import { useAgentLaunchSetupState } from './agent-launch-setup-state'
import { useSetupModelHighlight } from './use-setup-model-highlight'
import { AgentPickerLegacyModelsToggle } from './AgentPickerLegacyModelsToggle'
import { useLegacyModelsExpanded } from './use-legacy-models-expanded'
import { AgentLaunchInstallPrompt } from './AgentLaunchInstallPrompt'
import { AgentLaunchSetupSearchInput } from './AgentLaunchSetupSearchInput'
import { AgentPickerCatalogStatus } from './AgentPickerCatalogStatus'
import {
  AgentPickerSearchResults,
  agentLaunchSetupSearchResults,
  type AgentLaunchSetupSearch
} from './agent-picker-search-rows'
import { Command, CommandList, CommandEmpty, CommandGroup } from '@/components/ui/command'
import { useTranslate } from '@/i18n/use-translate'
import { isScreenSubmitShortcut } from '@/lib/keyboard/screen-submit-shortcut'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import {
  AgentLaunchSetupPanelBottom,
  type AgentLaunchSetupFooterHandle
} from './AgentLaunchSetupFooter'
import type { AgentPickerApplyFooterProps } from './AgentPickerApplyFooter'
import {
  acceptAgentPickerArguments,
  applyAgentPickerEdit,
  type AgentPickerEdit
} from '../../../../shared/agent-launch/picker/agent-launch-picker-edits'
import { agentPickerCatalogAuthoritative } from '../../../../shared/agent-launch/picker/agent-launch-picker-authority'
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
  onSearchQueryChange?: (query: string) => void
  composerMenu?: boolean
  children?: ReactNode
  frame?: (pane: ReactNode) => ReactNode
  searchSlot?: HTMLElement | null
  applyFooter?: AgentPickerApplyFooterProps
}

const unframed = (pane: ReactNode) => pane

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
  onSearchQueryChange,
  composerMenu,
  children,
  frame = unframed,
  searchSlot,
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
  const updateModelQuery = (query: string) => {
    setModelQuery(query)
    onSearchQueryChange?.(query)
  }
  const state = useAgentLaunchSetupState(entry, draft, disabled)
  const { models, currentModel, hasModels, catalogPending, catalogMessage, modelInArguments } =
    state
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
  const [legacyExpanded, toggleLegacy] = useLegacyModelsExpanded(
    models.some((model) => model.id === currentModel && model.isLegacy)
  )
  const modelRows = agentLaunchSetupModelRows(
    searching ? [] : models,
    offerDefault ? undefined : currentModel,
    modelQuery,
    legacyExpanded,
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
  const renderModelRow = (model: (typeof modelRows.rows)[number]) => {
    const current =
      showCurrentModel && (model.unlisted || (currentModel === model.id && !modelInArguments))
    const edit: AgentPickerEdit = { kind: 'choice', patch: { model: model.id } }
    return (
      <AgentPickerModelRow
        key={model.id}
        value={model.id}
        label={model.label}
        detail={modelRows.details.get(model.id)}
        current={current}
        disabled={state.modelDisabled}
        onSelect={() => model.unlisted || pickModel(edit, false)}
        onDoubleClick={model.unlisted ? undefined : () => pickModel(edit, true)}
      />
    )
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
      onValueChange={updateModelQuery}
      searchAllAgents={Boolean(search)}
      placeholder={searchPlaceholder}
      searching={searching}
      variant="pill"
    />
  )
  const insetSearch = <div className="shrink-0 px-2 pt-2 pb-1">{searchInput}</div>
  const noModelsLabel = t('agentPicker.noModels', 'No models match your search.')
  return (
    <div
      className={`flex w-full flex-col ${frame === unframed ? 'min-h-0' : 'shrink-0'}`}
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
          {...highlight.command}
          onPointerDownCapture={() => {
            enterPick.current = false
          }}
          onKeyDownCapture={(event) => {
            const enter = event.key === 'Enter' && !(event.target instanceof HTMLButtonElement)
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
          {searchSlot ? createPortal(insetSearch, searchSlot) : insetSearch}
          {!installed && !searching ? (
            <AgentLaunchInstallPrompt entry={entry} />
          ) : (
            <CommandList className="max-h-56 min-h-0 scroll-py-0" data-focus-behavior="page">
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
                        updateModelQuery('')
                      }
                      search?.onPick(setup, close)
                    }}
                    onPickAgent={(candidate) => {
                      const close = takeEnterPick()
                      if (applyFooter && !close) {
                        updateModelQuery('')
                      }
                      search?.onPickAgent(candidate, close)
                    }}
                  />
                ) : (
                  <>
                    {offerDefault ? (
                      <AgentPickerModelRow
                        value="agent-default-model"
                        label={t(
                          'components.native-chat.harnessSwitch.defaultModel',
                          'Default model'
                        )}
                        current={showCurrentModel && !currentModel}
                        disabled={state.modelDisabled}
                        onSelect={() => pickModel({ kind: 'remove-chip', key: 'model' }, false)}
                        onDoubleClick={() => pickModel({ kind: 'remove-chip', key: 'model' }, true)}
                      />
                    ) : null}
                    <AgentLaunchTextModelDefault
                      entry={entry}
                      disabled={state.modelDisabled}
                      modelInArguments={modelInArguments}
                      onSelect={pickModel}
                    />
                    {[
                      ...modelRows.rows.map(renderModelRow),
                      ...modelRows.legacyRows.map(renderModelRow),
                      <AgentPickerLegacyModelsToggle
                        key="legacy-toggle"
                        total={modelRows.legacyCount}
                        expanded={legacyExpanded}
                        disabled={disabled}
                        selection="palette"
                        onToggle={toggleLegacy}
                      />
                    ]}
                  </>
                )}
              </CommandGroup>
            </CommandList>
          )}
        </Command>
      )}
      <AgentLaunchSetupPanelBottom
        mode={mode}
        entry={entry}
        draft={draft}
        getDraft={getDraft}
        optionRows={state.optionRows}
        currentModel={currentModel}
        installed={installed}
        searching={searching}
        disabled={disabled}
        terminalBlocked={terminalBlocked}
        composerMenu={composerMenu}
        choices={choices}
        choiceListRef={choiceList}
        footerRef={footer}
        applyFooter={applyFooter}
        onEdit={editDraft}
        onUse={onUse}
        onFocusSearch={focusSearch}
      >
        {children}
      </AgentLaunchSetupPanelBottom>
    </div>
  )
}
