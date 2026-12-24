import { useEffect, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import type { UpdateStatus } from '../../../../shared/updater/update-status-types'
import { UPSTREAM_SERVICES_ENABLED } from '../../../../shared/upstream-services/upstream-services'

const IMPACT_REFRESH_MS = 5_000

/** Only the public Mac app can restart past running work; web clients and older preloads cannot. */
export function canRestartForUpdateNow(): boolean {
  return !UPSTREAM_SERVICES_ENABLED && Boolean(window.api?.updater?.restartNow)
}

export async function restartForUpdateNow(): Promise<void> {
  await window.api.updater.restartNow?.()
}

/** An update is downloaded and only the restart is left. */
export function isUpdateWaitingForRestart(status: UpdateStatus): boolean {
  return status.state === 'downloaded' && !status.installing && !status.requiredByTeam
}

/** Warns how many chats a restart stops; null when it stops none or the count is unknown. */
export function useUpdateRestartWarning(enabled: boolean): string | null {
  const t = useTranslate()
  const [chats, setChats] = useState(0)
  useEffect(() => {
    if (!enabled) {
      return
    }
    let cancelled = false
    const read = (): void => {
      void window.api.updater
        .getRestartImpact?.()
        .then((impact) => {
          if (!cancelled) {
            setChats(impact.chats)
          }
        })
        .catch((error: unknown) => {
          console.warn('[updates] Could not read what a restart would stop:', error)
        })
    }
    read()
    // Chats start and finish while the notice is up.
    const stop = installWindowVisibilityInterval({ run: read, intervalMs: IMPACT_REFRESH_MS })
    return () => {
      cancelled = true
      stop()
    }
  }, [enabled])
  return enabled && chats > 0
    ? t('updates.restartImpact.chats', '{{count}} chats will stop.', {
        count: chats,
        defaultValue_one: '{{count}} chat will stop.'
      })
    : null
}
