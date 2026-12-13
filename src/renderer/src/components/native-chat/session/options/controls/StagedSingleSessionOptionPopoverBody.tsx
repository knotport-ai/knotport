import { Button } from '@/components/ui/button'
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
import { AgentPickerApplyFooter } from '../../../../agent/AgentPickerApplyFooter'
import { useStagedLiveSessionOptions } from './staged-live-session-options'

export function StagedSingleSessionOptionPopoverBody(props: {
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
  const {
    model,
    modelReason,
    options,
    previewSnapshot,
    pendingIds,
    cliUpdate,
    onSet,
    onAction,
    onClose
  } = props
  const staged = useStagedLiveSessionOptions({ model, options, previewSnapshot })
  const busy = pendingIds.has(model.id)
  const hasStageableControls =
    (model.kind.type === 'select' && !model.action) || options.some((option) => !option.action)

  const applyAndClose = (overrideModelValue?: string): void => {
    staged.commitStaged(onSet, overrideModelValue)
    onClose()
  }

  return (
    <>
      {staged.stagedModel.kind.type === 'select' && !staged.stagedModel.action ? (
        <NativeChatModelCombobox
          choices={staged.stagedModel.kind.choices}
          currentValue={staged.stagedModel.fallbackModel ?? staged.stagedModel.kind.currentValue}
          readOnly={!staged.stagedModel.settable}
          readOnlyReason={modelReason}
          busy={busy}
          onSelect={(value) => staged.stageOption(model, value)}
          onCommitSelect={applyAndClose}
          cliUpdate={cliUpdate}
        />
      ) : (
        <NativeChatSessionOptionWriteGroup busy={busy} className="flex flex-col p-1">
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
      <NativeChatSessionOptionRows
        options={staged.stagedOptions}
        shownReason={model.settable ? null : modelReason}
        pendingIds={pendingIds}
        onSet={staged.stageOption}
        onAction={onAction}
      />
      {hasStageableControls ? (
        <AgentPickerApplyFooter
          helperText={model.settable ? null : modelReason}
          canApply={staged.isDirty && !busy}
          disabled={busy}
          onApply={() => applyAndClose()}
        />
      ) : null}
    </>
  )
}
