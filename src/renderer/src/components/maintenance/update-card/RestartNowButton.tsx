import type React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '../../ui/button'

/**
 * Restarts without waiting for running work, which stops. It takes the place of Restart to update
 * the moment that starts waiting, so the second click of a double-click there must not press it.
 */
export function RestartNowButton({
  onRestartNow,
  ...button
}: Omit<React.ComponentProps<typeof Button>, 'children' | 'onClick' | 'type'> & {
  onRestartNow: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Button
      {...button}
      type="button"
      onClick={(event) => {
        if (event.detail <= 1) {
          onRestartNow()
        }
      }}
    >
      {t('updates.teamRequired.restartNow', 'Restart now')}
    </Button>
  )
}
