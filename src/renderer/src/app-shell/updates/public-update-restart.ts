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

/**
 * Stops running work. Only Restart now asks for it, with the status it was shown for: main refuses
 * once that wait for running work is over, even when a newer one has begun.
 */
export async function restartForUpdateNow(shown: UpdateStatus): Promise<void> {
  if (shown.state === 'downloaded' && shown.restartWaitId !== undefined) {
    await window.api.updater.restartNow?.({ id: shown.restartWaitId, version: shown.version })
  }
}

/** Running work holds the restart someone asked for. Only a wait that main has named can be ended. */
export function isRestartWaitingForWork(status: UpdateStatus): boolean {
  return status.state === 'downloaded' && status.restartWaitId !== undefined
}

/** An update is downloaded and only the restart is left. */
export function isUpdateWaitingForRestart(status: UpdateStatus): boolean {
  return status.state === 'downloaded' && !status.installing && !status.requiredByTeam
}

/** Warns how many chats and terminals a restart ends; null when none, or when that is unknown. */
export function useUpdateRestartWarning(enabled: boolean): string | null {
  const t = useTranslate()
  const [chats, setChats] = useState(0)
  const [terminals, setTerminals] = useState(0)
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
            setTerminals(impact.terminals)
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
  const warnings: string[] = []
  if (enabled && chats > 0) {
    warnings.push(
      t('updates.restartImpact.chats', '{{count}} chats will stop.', {
        count: chats,
        defaultValue_one: '{{count}} chat will stop.'
      })
    )
  }
  if (enabled && terminals > 0) {
    warnings.push(
      t('updates.restartImpact.terminals', '{{count}} terminals will close.', {
        count: terminals,
        defaultValue_one: '{{count}} terminal will close.'
      })
    )
  }
  return warnings.length > 0 ? warnings.join(' ') : null
}
