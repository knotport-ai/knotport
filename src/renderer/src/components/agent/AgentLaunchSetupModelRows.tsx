import type { ComponentProps } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { AgentLaunchTextModelDefault } from './AgentLaunchTextModelDefault'
import { AgentPickerModelRow } from './AgentPickerModelRow'
import type { agentLaunchSetupModelRows } from './agent-launch-setup-option-rows'
import type { AgentPickerEdit } from '../../../../shared/agent-launch/picker/agent-launch-picker-edits'

type ModelRows = ReturnType<typeof agentLaunchSetupModelRows>

/** One agent's models. A click picks a model; a double-click also closes the picker. */
export function AgentLaunchSetupModelRows({
  entry,
  rows,
  details,
  offerDefault,
  currentModel,
  showCurrentModel,
  modelInArguments,
  disabled,
  onPick
}: Pick<ModelRows, 'rows' | 'details'> &
  Pick<ComponentProps<typeof AgentLaunchTextModelDefault>, 'entry' | 'modelInArguments'> & {
    /** The agent lists no models, so its own default is the one choice. */
    offerDefault: boolean
    currentModel: string | undefined
    showCurrentModel: boolean
    disabled: boolean
    onPick: (edit: AgentPickerEdit, close?: boolean) => void
  }): React.JSX.Element {
  const t = useTranslate()
  const agentDefault: AgentPickerEdit = { kind: 'remove-chip', key: 'model' }
  return (
    <>
      {offerDefault ? (
        <AgentPickerModelRow
          value="agent-default-model"
          label={t('components.native-chat.harnessSwitch.defaultModel', 'Default model')}
          current={showCurrentModel && !currentModel}
          disabled={disabled}
          onSelect={() => onPick(agentDefault, false)}
          onDoubleClick={() => onPick(agentDefault, true)}
        />
      ) : null}
      <AgentLaunchTextModelDefault
        entry={entry}
        disabled={disabled}
        modelInArguments={modelInArguments}
        onSelect={onPick}
      />
      {rows.map((model) => {
        const edit: AgentPickerEdit = { kind: 'choice', patch: { model: model.id } }
        return (
          <AgentPickerModelRow
            key={model.id}
            value={model.id}
            label={model.label}
            detail={details.get(model.id)}
            current={
              showCurrentModel &&
              (model.unlisted || (currentModel === model.id && !modelInArguments))
            }
            disabled={disabled}
            onSelect={() => model.unlisted || onPick(edit, false)}
            onDoubleClick={model.unlisted ? undefined : () => onPick(edit, true)}
          />
        )
      })}
    </>
  )
}
