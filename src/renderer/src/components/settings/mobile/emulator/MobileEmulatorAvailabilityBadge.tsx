import { useTranslate } from '@/i18n/use-translate'
import { StatusBadge } from '@/components/ui/status-badge'

/** Emulator availability beside the Availability row: Disabled, Checking..., Ready or Needs setup. */
export function MobileEmulatorAvailabilityBadge({
  enabled,
  available,
  refreshing
}: {
  enabled: boolean
  /** Null until the first availability check answers. */
  available: boolean | null
  refreshing: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const label = !enabled
    ? t('auto.components.settings.MobileEmulatorSettingsPane.a4f1c82d90', 'Disabled')
    : available === null
      ? t('auto.components.settings.MobileEmulatorSettingsPane.b5e2d93e01', 'Checking...')
      : available
        ? t('auto.components.settings.MobileEmulatorSettingsPane.c6f3ea4f12', 'Ready')
        : t('auto.components.settings.MobileEmulatorSettingsPane.d704fb5023', 'Needs setup')
  return (
    <StatusBadge
      tone={!enabled || available === null ? 'neutral' : available ? 'success' : 'warning'}
      busy={refreshing || (enabled && available === null)}
    >
      {label}
    </StatusBadge>
  )
}
