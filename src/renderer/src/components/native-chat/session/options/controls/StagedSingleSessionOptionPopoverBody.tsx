import { useTranslate } from '@/i18n/use-translate'
import type {
  SessionOptionDescriptor,
  SessionOptionsCliUpdate,
  SessionOptionsSurface,
  SessionOptionValue
} from '../../../../../../../shared/native-chat/input/native-chat-session-options'
import { sayNativeChatSessionOptionTranslated as say } from './native-chat-session-option-labels-text'
import { NativeChatLiveModelPane } from './NativeChatLiveModelPane'
import { AgentPickerApplyFooter } from '../../../../agent/AgentPickerApplyFooter'
import { AgentPickerShell } from '../../../../agent/AgentPickerModelCard'
import { useStagedLiveSessionOptions } from './staged-live-session-options'

/** The picker for a chat that cannot change agents: one agent's models and options, no rail. */
export function StagedSingleSessionOptionPopoverBody({
  model,
  modelReason,
  options,
  previewSnapshot,
  pendingIds,
  cliUpdate,
  onSet,
  onAction,
  onClose
}: {
  model: SessionOptionDescriptor
  modelReason: string | null
  options: readonly SessionOptionDescriptor[]
  previewSnapshot?: SessionOptionsSurface['previewSnapshot']
  pendingIds: ReadonlySet<string>
  cliUpdate?: SessionOptionsCliUpdate
  onSet: (descriptor: SessionOptionDescriptor, value: SessionOptionValue) => void
  onAction: (descriptor: SessionOptionDescriptor) => void
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const staged = useStagedLiveSessionOptions({ model, options, previewSnapshot })
  const busy = pendingIds.has(model.id)
  const applyAndClose = (overrideModelValue?: string): void => {
    staged.commitStaged(onSet, overrideModelValue)
    onClose()
  }
  const listsModels = model.kind.type === 'select' && !model.action
  const pane = (
    <NativeChatLiveModelPane
      title={say('model')}
      compact
      model={model}
      modelReason={modelReason}
      staged={staged}
      pendingIds={pendingIds}
      busy={busy}
      cliUpdate={cliUpdate}
      onCommit={applyAndClose}
      onAction={onAction}
    />
  )
  const footer = (
    <AgentPickerApplyFooter
      helperText={
        model.settable || !modelReason
          ? t('agentPicker.appliesNextTurn', 'Applies to next turn')
          : modelReason
      }
      canApply={staged.isDirty && !busy}
      disabled={busy}
      onApply={() => applyAndClose()}
    />
  )
  return listsModels ? (
    <AgentPickerShell footer={footer}>
      <div data-agent-launch-setup="" className="flex flex-1 flex-col">
        {pane}
      </div>
    </AgentPickerShell>
  ) : (
    <>
      {pane}
      {options.some((option) => !option.action) ? footer : null}
    </>
  )
}
