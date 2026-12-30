import { useTranslate } from '@/i18n/use-translate'
import { StatusBadge } from '@/components/ui/status-badge'
import { SwapLabel } from '@/components/ui/swap-label'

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
  const state = !enabled
    ? 'disabled'
    : available === null
      ? 'checking'
      : available
        ? 'ready'
        : 'needsSetup'
  // Every state is laid out, so the text beside the badge wraps the same whichever one shows.
  return (
    <SwapLabel
      active={state}
      align="end"
      options={{
        disabled: (
          <StatusBadge busy={refreshing}>
            {t('auto.components.settings.MobileEmulatorSettingsPane.a4f1c82d90', 'Disabled')}
          </StatusBadge>
        ),
        checking: (
          <StatusBadge busy>
            {t('auto.components.settings.MobileEmulatorSettingsPane.b5e2d93e01', 'Checking...')}
          </StatusBadge>
        ),
        ready: (
          <StatusBadge tone="success" busy={refreshing}>
            {t('auto.components.settings.MobileEmulatorSettingsPane.c6f3ea4f12', 'Ready')}
          </StatusBadge>
        ),
        needsSetup: (
          <StatusBadge tone="warning" busy={refreshing}>
            {t('auto.components.settings.MobileEmulatorSettingsPane.d704fb5023', 'Needs setup')}
          </StatusBadge>
        )
      }}
    />
  )
}
