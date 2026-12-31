import { useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandList
} from '@/components/ui/command'
import { useTranslate } from '@/i18n/use-translate'
import type {
  SessionOptionsCliUpdate,
  SessionOptionSelectChoice
} from '../../../../../../../shared/native-chat/input/native-chat-session-options'
import { nativeChatSessionChoiceLabel } from '../../../../../../../shared/native-chat/input/session-options/native-chat-session-option-labels'
import { nativeChatModelDuplicateNameDetails } from '../../../../../../../shared/native-chat/input/session-options/native-chat-model-duplicate-names'
import {
  nativeChatModelSearchIndex,
  nativeChatModelSearchMatcher,
  nativeChatModelSearchText
} from '../../../../../../../shared/native-chat/input/session-options/native-chat-model-search'
import { sayNativeChatSessionOptionTranslated as say } from './native-chat-session-option-labels-text'
import { NativeChatSessionOptionWriteGroup } from './NativeChatSessionOptionWriteGroup'
import {
  AgentPickerModelCard,
  AgentPickerModelSkeleton,
  AgentPickerSearchEnd,
  AgentPickerSearchRow
} from '../../../../agent/AgentPickerModelCard'
import { AgentPickerModelRow } from '../../../../agent/AgentPickerModelRow'
import { useCommandActiveOption } from '../../../../agent/use-command-active-option'
import { NativeChatModelNeedsCliUpdateRow } from './NativeChatModelNeedsCliUpdateRow'

type NativeChatModelComboboxProps = {
  choices: readonly SessionOptionSelectChoice[]
  currentValue: string | undefined
  /** Choices stay listed and searchable, but cannot be picked. */
  readOnly: boolean
  /** Why there are no choices to list. */
  emptyReason: string | null
  /** The list is still on the way. */
  loading?: boolean
  /** A write is in flight; the rows take no pick until it settles, and the search stays usable. */
  busy: boolean
  /** Called when a model row is clicked; stages the model in the open picker. */
  onSelect: (value: string) => void
  /** Optional immediate commit on double-click. */
  onCommitSelect?: (value: string) => void
  /** The chat host's own CLI, too old for models on Knotport's list. */
  cliUpdate?: SessionOptionsCliUpdate
  /** Override search placeholder, e.g. "Search Claude models…" inside the many-harness switcher. */
  placeholder?: string
  /** Whose models these are, over the list. */
  title: string
  /** Mode chips over the list, and option rows under it. */
  actions?: ReactNode
  rows?: ReactNode
}

export function NativeChatModelCombobox({
  choices,
  currentValue,
  readOnly,
  emptyReason,
  loading,
  busy,
  onSelect,
  onCommitSelect,
  cliUpdate,
  placeholder,
  title,
  actions,
  rows
}: NativeChatModelComboboxProps): React.JSX.Element {
  const t = useTranslate()
  const searchLabel =
    placeholder ?? t('components.native-chat.composer.searchModels', 'Search models…')
  const search = useRef<HTMLInputElement>(null)
  const command = useRef<HTMLDivElement>(null)
  useCommandActiveOption(command)
  const [query, setQuery] = useState('')
  const matcher = useMemo(() => nativeChatModelSearchMatcher(query), [query])
  // A query of only "/" or "-" filters nothing, so it browses rather than revealing search-only rows.
  const searching = matcher !== null
  // Built on a list's first search and reused after; cmdk asks for every row on every keystroke.
  const searchTexts = searching
    ? nativeChatModelSearchIndex(choices, (choice) => nativeChatSessionChoiceLabel(choice, say))
    : null
  // Why not cmdk's scorer: it matches scattered letters and reorders the host's list.
  const modelChoiceFilter = (value: string, search: string, keywords?: string[]): number => {
    const matches = search === query ? matcher : nativeChatModelSearchMatcher(search)
    if (!matches) {
      return 1
    }
    const text = searchTexts?.get(value) ?? nativeChatModelSearchText([value, ...(keywords ?? [])])
    return matches(text) ? 1 : 0
  }
  // The current value stays listed even while a pending pick still carries its hidden flag.
  const listed = choices.filter(
    (choice) => searching || !choice.hidden || choice.value === currentValue
  )
  // A model the CLI already lists is pickable, whatever the list says it needs.
  const needsUpdate = cliUpdate
    ? cliUpdate.models.filter((model) => !choices.some((choice) => choice.value === model.id))
    : []
  const duplicateDetails = nativeChatModelDuplicateNameDetails(listed, (choice) =>
    nativeChatSessionChoiceLabel(choice, say)
  )
  const renderChoice = (choice: SessionOptionSelectChoice) => {
    const label = nativeChatSessionChoiceLabel(choice, say)
    const current = choice.value === currentValue
    return (
      <AgentPickerModelRow
        key={choice.value}
        value={choice.value}
        label={label}
        detail={duplicateDetails.get(choice.value)}
        current={current}
        disabled={readOnly}
        onSelect={() => onSelect(choice.value)}
        onDoubleClick={onCommitSelect ? () => onCommitSelect(choice.value) : undefined}
      />
    )
  }
  return (
    <Command
      ref={command}
      surface="inline"
      density="model"
      className="h-auto min-h-0 flex-1"
      // The agent picker's flat surface, so this list matches every other agent's.
      data-agent-launch-setup=""
      label={searchLabel}
      filter={modelChoiceFilter}
      defaultValue={currentValue}
    >
      <AgentPickerSearchRow>
        <CommandInput
          ref={search}
          variant="pill"
          placeholder={searchLabel}
          value={query}
          onValueChange={setQuery}
          trailing={<AgentPickerSearchEnd query={query} />}
        />
      </AgentPickerSearchRow>
      <AgentPickerModelCard
        title={title}
        count={choices.filter((choice) => !choice.hidden).length}
        loading={loading}
        actions={actions}
        rows={rows}
      >
        <CommandList
          className="max-h-none min-h-0 flex-1 scroll-py-0"
          // cmdk rows override inherited aria-disabled, so announce pending writes on the list too.
          aria-busy={busy}
          // Keep focus in search; model changes can remove or disable the clicked option.
          onMouseDown={(event) => {
            event.preventDefault()
            search.current?.focus()
          }}
        >
          {loading ? (
            <AgentPickerModelSkeleton />
          ) : (
            <CommandEmpty>
              {searching || !emptyReason
                ? t('components.native-chat.composer.noModelsMatch', 'No models match your search.')
                : emptyReason}
            </CommandEmpty>
          )}
          <NativeChatSessionOptionWriteGroup busy={busy}>
            <CommandGroup>
              {/* One keyed array, so a model that becomes pickable keeps its place in the list. */}
              {[
                ...(cliUpdate
                  ? needsUpdate.map((model) => (
                      <NativeChatModelNeedsCliUpdateRow
                        key={`cli-update:${model.id}`}
                        model={model}
                        update={cliUpdate}
                      />
                    ))
                  : []),
                ...listed.map(renderChoice)
              ]}
            </CommandGroup>
          </NativeChatSessionOptionWriteGroup>
        </CommandList>
      </AgentPickerModelCard>
    </Command>
  )
}
