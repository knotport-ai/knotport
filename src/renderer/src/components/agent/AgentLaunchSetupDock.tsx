import type { ComponentProps } from 'react'
import { AgentLaunchSetupPermission } from './AgentLaunchSetupPermission'
import { AgentPickerDock } from './AgentPickerModelCard'
import { NativeChatSessionEffortDock } from '../native-chat/session/options/controls/NativeChatSessionOptionRows'

/** The rows under the model card: effort, then permissions where the picker keeps them. */
export function AgentLaunchSetupDock({
  entry,
  draft,
  disabled,
  optionParts,
  shown,
  loading,
  onEdit
}: ComponentProps<typeof AgentLaunchSetupPermission> & {
  optionParts: Pick<
    ComponentProps<typeof NativeChatSessionEffortDock>,
    'options' | 'pendingIds' | 'onSet'
  >
  /** False while a search or an install prompt stands in for this agent's models. */
  shown: boolean
  loading: boolean
}): React.JSX.Element {
  return (
    <>
      <AgentPickerDock>
        <NativeChatSessionEffortDock
          {...optionParts}
          inactive={disabled}
          loading={!shown || loading}
        />
      </AgentPickerDock>
      {entry.keptSetup?.permissions ? (
        <div className="flex h-9 shrink-0 items-start px-3.5">
          {shown ? (
            <AgentLaunchSetupPermission {...{ entry, draft, disabled }} onEdit={onEdit} />
          ) : null}
        </div>
      ) : null}
    </>
  )
}
