import { toast } from 'sonner'
import type {
  DeveloperPermissionId,
  DeveloperPermissionStatus
} from '../../../../../shared/app-lifecycle/permissions/developer-permissions-types'
import { useTranslate } from '@/i18n/use-translate'
import { SwapLabel } from '../../ui/swap-label'
import { SettingsTextAction } from '../form-controls/SettingsTextAction'

type DeveloperPermissionActionsProps = {
  id: DeveloperPermissionId
  actionLabel: string
  pending: boolean
  status: DeveloperPermissionStatus | undefined
  onRequest: (id: DeveloperPermissionId) => void
}

export function DeveloperPermissionActions({
  id,
  actionLabel,
  pending,
  status,
  onRequest
}: DeveloperPermissionActionsProps): React.JSX.Element {
  const t = useTranslate()
  const openSettings = async (): Promise<void> => {
    try {
      await window.api.developerPermissions.openSettings({ id })
    } catch {
      toast.error(
        t(
          'auto.components.settings.DeveloperPermissionsPane.openSettingsFailed',
          'Could not open System Settings'
        )
      )
    }
  }

  const openSettingsAction = (label: string): React.JSX.Element => (
    <SettingsTextAction external onClick={() => void openSettings()}>
      {label}
    </SettingsTextAction>
  )

  // Requesting access that macOS already granted does nothing, so the row offers the pane that revokes it.
  if (status === 'granted') {
    return openSettingsAction(
      t('auto.components.settings.DeveloperPermissionsPane.b8cd05701d', 'Open settings')
    )
  }

  return (
    <div className="flex flex-col items-end gap-1.5">
      <SettingsTextAction
        external
        disabled={pending || status === 'unsupported'}
        onClick={() => onRequest(id)}
      >
        <SwapLabel
          active={pending ? 'pending' : 'idle'}
          align="end"
          options={{
            pending: t(
              'auto.components.settings.DeveloperPermissionsPane.dac08ec03e',
              'Working...'
            ),
            idle: actionLabel
          }}
        />
      </SettingsTextAction>
      {id === 'local-network'
        ? openSettingsAction(
            t('auto.components.settings.DeveloperPermissionsPane.b8cd05701d', 'Open settings')
          )
        : null}
    </div>
  )
}
