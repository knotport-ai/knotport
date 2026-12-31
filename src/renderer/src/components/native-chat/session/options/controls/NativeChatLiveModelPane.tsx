import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { AgentPickerDock, AgentPickerModelCard } from '../../../../agent/AgentPickerModelCard'
import type {
  SessionOptionDescriptor,
  SessionOptionsCliUpdate
} from '../../../../../../../shared/native-chat/input/native-chat-session-options'
import { nativeChatSessionOptionActionLabel } from '../../../../../../../shared/native-chat/input/session-options/native-chat-session-option-labels'
import { sayNativeChatSessionOptionTranslated as say } from './native-chat-session-option-labels-text'
import { NativeChatModelCombobox } from './NativeChatModelCombobox'
import { isEffortLevelsDescriptor } from './native-chat-effort-levels'
import {
  NativeChatSessionEffortDock,
  NativeChatSessionOptionChips,
  NativeChatSessionOptionRows
} from './NativeChatSessionOptionRows'
import { NativeChatSessionOptionWriteGroup } from './NativeChatSessionOptionWriteGroup'
import type { useStagedLiveSessionOptions } from './staged-live-session-options'

/** The running session's models and options: the same search, card and effort row as any other agent's. */
export function NativeChatLiveModelPane({
  title,
  placeholder,
  model,
  modelReason,
  staged,
  pendingIds,
  busy,
  cliUpdate,
  compact,
  onCommit,
  onAction
}: {
  title: string
  placeholder?: string
  model: SessionOptionDescriptor
  modelReason: string | null
  staged: ReturnType<typeof useStagedLiveSessionOptions>
  pendingIds: ReadonlySet<string>
  busy: boolean
  cliUpdate?: SessionOptionsCliUpdate
  /** Nothing to browse to, so a pane without a model list is only as tall as its controls. */
  compact?: boolean
  /** A model picked with a double click, applied at once. */
  onCommit: (model: string) => void
  onAction: (descriptor: SessionOptionDescriptor) => void
}): React.JSX.Element {
  const { stagedModel, stagedOptions, stageOption } = staged
  const parts = { options: stagedOptions, pendingIds, onSet: stageOption }
  const chips = <NativeChatSessionOptionChips {...parts} onAction={onAction} />
  const rows = (
    <NativeChatSessionOptionRows
      {...parts}
      shownReason={model.settable ? null : modelReason}
      onAction={onAction}
    />
  )
  const choices =
    stagedModel.kind.type === 'select' && !stagedModel.action ? stagedModel.kind.choices : null
  const short = Boolean(compact) && !choices
  const loading = choices?.length === 0 && stagedModel.disabledReason === 'models-loading'
  return (
    <>
      {choices && stagedModel.kind.type === 'select' ? (
        <NativeChatModelCombobox
          title={title}
          actions={chips}
          rows={rows}
          choices={choices}
          currentValue={stagedModel.fallbackModel ?? stagedModel.kind.currentValue}
          readOnly={!stagedModel.settable}
          emptyReason={modelReason}
          loading={loading}
          busy={busy}
          onSelect={(value) => stageOption(model, value)}
          onCommitSelect={onCommit}
          cliUpdate={cliUpdate}
          placeholder={placeholder}
        />
      ) : (
        // The agent picks its model in a screen of its own, so there is nothing here to search.
        <div className={cn('flex flex-col pt-2', short ? 'pb-2' : 'min-h-0 flex-1')}>
          <AgentPickerModelCard compact={short} title={title} actions={chips} rows={rows}>
            <NativeChatSessionOptionWriteGroup busy={busy} className="min-h-0 flex-1 p-1">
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
          </AgentPickerModelCard>
        </div>
      )}
      {short && !stagedOptions.some((option) => isEffortLevelsDescriptor(option)) ? null : (
        <AgentPickerDock>
          <NativeChatSessionEffortDock {...parts} loading={loading} />
        </AgentPickerDock>
      )}
    </>
  )
}
