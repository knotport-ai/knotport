import type { Ref } from 'react'
import { CommandInput } from '@/components/ui/command'
import { useTranslate } from '@/i18n/use-translate'
import { AgentPickerSearchEnd } from './AgentPickerModelCard'
import { AgentPickerRefreshModelsButton } from './AgentPickerRefreshModelsButton'
import type { AgentPickerEntry } from '../../../../shared/agent-launch/picker/agent-launch-picker'

export function AgentLaunchSetupSearchInput({
  entry,
  inputRef,
  autoFocus,
  disabled,
  catalogPending,
  value,
  onValueChange,
  searchAllAgents,
  placeholder,
  variant = 'pill'
}: {
  entry: AgentPickerEntry
  inputRef?: Ref<HTMLInputElement>
  autoFocus: boolean
  disabled: boolean
  catalogPending: boolean
  value: string
  onValueChange: (value: string) => void
  searchAllAgents: boolean
  placeholder?: string
  variant?: 'default' | 'pill'
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <CommandInput
      ref={inputRef}
      variant={variant}
      autoFocus={autoFocus}
      disabled={disabled}
      aria-busy={catalogPending}
      value={value}
      onValueChange={onValueChange}
      aria-label={
        searchAllAgents
          ? t('agentPicker.searchAllModelsAndAgents', 'Search all models and agents')
          : t('agentPicker.searchModels', 'Search models')
      }
      placeholder={
        placeholder ??
        (searchAllAgents
          ? t('agentPicker.searchAllModelsAndAgentsPlaceholder', 'Search all agents & models…')
          : t('agentPicker.searchAgentModels', 'Search {{agent}} models…', { agent: entry.label }))
      }
      trailing={
        <AgentPickerSearchEnd query={value}>
          <AgentPickerRefreshModelsButton entry={entry} disabled={disabled} />
        </AgentPickerSearchEnd>
      }
    />
  )
}
