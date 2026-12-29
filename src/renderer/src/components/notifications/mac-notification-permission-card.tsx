import { useEffect, useRef, useState } from 'react'
import { BellRing, Check, Settings, TriangleAlert } from 'lucide-react'
import type { NotificationDeliveryProbeResult } from '../../../../shared/notifications/notification-settings-types'
import { Button } from '@/components/ui/button'
import { SwapLabel, SwapSlot } from '@/components/ui/swap-label'
import { createAsyncCache, useCachedState } from '@/hooks/use-cached-async'
import { useTranslate } from '@/i18n/use-translate'
import { createDeadlineTimer } from '@/lib/send-retry-scheduling'

// The last answer from this Mac, so coming back shows it at once instead of pushing the page down.
const lastPermissionStates = createAsyncCache<MacNotificationPermissionState | null>()

export type MacNotificationPermissionState =
  | 'checking'
  | 'unknown'
  | 'pending'
  | 'granted'
  | 'denied'

export function resolveMacNotificationPermissionState(
  probe: NotificationDeliveryProbeResult
): MacNotificationPermissionState | null {
  if (probe.state === 'unsupported') {
    return null
  }
  // Delivery alone is not proof of authorization. Focus may silence a granted banner.
  if (!probe.authoritative || probe.state === 'unknown') {
    return 'unknown'
  }
  if (probe.state === 'awaiting-decision') {
    return 'pending'
  }
  return probe.state === 'delivered' ? 'granted' : 'denied'
}

export function useMacNotificationPermissionState(
  enabled = true,
  requestOnMount = true
): [MacNotificationPermissionState | null, () => void, () => void] {
  const [state, setState] = useCachedState(lastPermissionStates, { host: 'local' }, null)
  const [request, setRequest] = useState(0)
  const [refresh, setRefresh] = useState(0)
  const handled = useRef(0)
  useEffect(() => {
    if (!enabled) {
      setState(null)
      return
    }
    let cancelled = false
    let generation = 0
    const retry = createDeadlineTimer(() => void check(false))
    let attempts = 0
    const check = async (prompt: boolean): Promise<void> => {
      const current = ++generation
      retry.cancel()
      try {
        const status = await window.api.notifications.getPermissionStatus()
        if (cancelled || current !== generation) {
          return
        }
        if (status.platform !== 'darwin' || !status.supported) {
          // An answer remembered from when this Mac could notify no longer holds.
          setState(null)
          return
        }
        if (prompt) {
          handled.current = request
          setState('checking')
        }
        const probe = await window.api.notifications.probeDelivery(
          prompt ? { force: true } : { observeOnly: true }
        )
        if (cancelled || current !== generation) {
          return
        }
        const next = resolveMacNotificationPermissionState(probe)
        setState(next)
        if (next === 'pending' && attempts++ < 72) {
          retry.scheduleBy(Date.now() + 2500)
        }
      } catch {
        if (!cancelled && current === generation) {
          setState('unknown')
        }
      }
    }
    const onFocus = (): void => {
      void check(false)
    }
    window.addEventListener('focus', onFocus)
    void check(request > handled.current || (requestOnMount && refresh === 0 && request === 0))
    return () => {
      cancelled = true
      retry.cancel()
      window.removeEventListener('focus', onFocus)
    }
  }, [enabled, requestOnMount, request, refresh, setState])
  return [enabled ? state : null, () => setRefresh((n) => n + 1), () => setRequest((n) => n + 1)]
}

const PERMISSION_ICONS: Record<MacNotificationPermissionState, React.ReactNode> = {
  checking: <BellRing className="mt-0.5 size-4 shrink-0 text-muted-foreground" />,
  unknown: <BellRing className="mt-0.5 size-4 shrink-0 text-muted-foreground" />,
  pending: <BellRing className="mt-0.5 size-4 shrink-0 text-muted-foreground" />,
  granted: <Check className="mt-0.5 size-4 shrink-0 text-foreground" />,
  denied: <TriangleAlert className="mt-0.5 size-4 shrink-0 text-status-warning" />
}

/** One card in every state, laid out for the longest of its words, so an answer moves nothing. */
export function MacNotificationPermissionCard({
  state,
  onRequest
}: {
  onRequest: () => void
  state: MacNotificationPermissionState | null
}): React.JSX.Element | null {
  const t = useTranslate()
  if (state === null) {
    return null
  }
  const turnOnInSettings = t(
    'auto.components.onboarding.mac.notification.permission.card.721d2bedb6',
    'Turn on Allow notifications for Knotport in System Settings.'
  )
  return (
    <section
      data-mac-notification-permission={state}
      className="flex flex-wrap items-center justify-between gap-3 rounded-settings-group border border-border bg-settings-surface px-3 py-[9px]"
    >
      <div className="flex min-w-0 items-start gap-3">
        {PERMISSION_ICONS[state]}
        <div role={state === 'denied' ? 'alert' : undefined} className="min-w-0 space-y-0.5">
          <div className="text-sm font-medium text-foreground">
            <SwapLabel
              active={state}
              options={{
                checking: t(
                  'auto.components.onboarding.NotificationStep.56b836215c',
                  'Checking notification permission…'
                ),
                unknown: t('settings.notifications.unknown', 'Notification permission is unknown'),
                pending: t(
                  'auto.components.onboarding.NotificationStep.95d99b52fa',
                  'Allow notifications for Knotport'
                ),
                granted: t(
                  'auto.components.onboarding.NotificationStep.fd84d3e9b8',
                  'Notifications are enabled'
                ),
                denied: t(
                  'auto.components.onboarding.NotificationStep.90b5d2e363',
                  'Notifications are off in macOS'
                )
              }}
            />
          </div>
          <p className="max-w-[58ch] text-[13px] leading-relaxed text-muted-foreground">
            <SwapLabel
              active={state}
              options={{
                checking: null,
                unknown: turnOnInSettings,
                pending: t(
                  'auto.components.onboarding.mac.notification.permission.card.f696515944',
                  'Click Allow in the macOS dialog.'
                ),
                granted: t(
                  'auto.components.onboarding.NotificationStep.4f7bce5644',
                  'macOS allows Knotport to send alerts.'
                ),
                denied: turnOnInSettings
              }}
            />
          </p>
        </div>
      </div>
      <div className="ml-auto flex flex-wrap justify-end gap-2">
        <SwapSlot present={state === 'unknown' || state === 'checking'}>
          <Button type="button" size="sm" busy={state === 'checking'} onClick={onRequest}>
            {t('settings.notifications.allow', 'Request permission')}
          </Button>
        </SwapSlot>
        <Button
          type="button"
          variant={state === 'denied' ? 'default' : 'outline'}
          size="sm"
          className="gap-2"
          onClick={() => void window.api.notifications.openSystemSettings()}
        >
          <Settings className="size-3.5" />
          {t('auto.components.onboarding.NotificationStep.4f6a1da718', 'Open System Settings')}
        </Button>
      </div>
    </section>
  )
}
