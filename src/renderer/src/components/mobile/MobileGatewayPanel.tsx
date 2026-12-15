import { Cloud, Monitor } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { Switch } from '../ui/switch'

type Result = Awaited<ReturnType<typeof window.api.mobile.gatewayLink>>
type Action = Parameters<typeof window.api.mobile.gatewayLink>[0]

/** The one place gateways are managed: this computer's reach from the internet, and the owner's
 *  cloud gateway. Shown beside pairing codes and in Settings, and hidden while the gateway is off. */
export function MobileGatewayPanel({
  onChanged,
  className
}: {
  /** Invalidate any offer minted under a previous routing policy. */
  onChanged?: () => void
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const [state, setState] = useState<Extract<Result, { ok: true }> | undefined>(undefined)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const revision = useRef(0)

  const previousRoute = useRef<string | undefined>(undefined)
  const route =
    state && JSON.stringify([state.publicAccess, state.link?.url, state.link?.connected])
  useEffect(() => {
    if (previousRoute.current !== undefined && route !== previousRoute.current) {
      onChanged?.()
    }
    previousRoute.current = route
  }, [route, onChanged])

  useEffect(() => {
    if (busy) {
      return
    }
    let live = true
    const refresh = (): void => {
      const request = ++revision.current
      void window.api.mobile
        .gatewayLink({ action: 'status' })
        .then((result) => {
          if (live && request === revision.current) {
            setState(result.ok ? result : undefined)
          }
        })
        .catch(() => {
          if (live && request === revision.current) {
            setState(undefined)
          }
        })
    }
    refresh()
    const timer = window.setInterval(refresh, 15_000)
    return () => {
      live = false
      window.clearInterval(timer)
    }
  }, [busy])

  const run = useCallback((action: Action, failure: string, done?: () => void): void => {
    revision.current += 1
    setBusy(true)
    void window.api.mobile
      .gatewayLink(action)
      .then((result) => {
        if (result.ok) {
          setState(result)
          done?.()
        } else {
          toast.error(result.message ?? failure)
        }
      })
      .catch(() => toast.error(failure))
      .finally(() => setBusy(false))
  }, [])

  if (state === undefined) {
    return null
  }
  // The built-in public relay is this computer's own route; only a linked gateway of the owner's
  // counts as a cloud gateway.
  const cloud = state.link !== null && !state.link.open ? state.link : null
  const internetOn = cloud !== null || state.publicAccess
  const computerMeta = state.link?.connected
    ? cloud
      ? t('components.mobile.gateways.computerViaCloud', 'Connected to your cloud gateway.')
      : t('components.mobile.gateways.computerPublic', 'Connected to the public relay.')
    : internetOn
      ? t('components.mobile.gateways.connecting', 'Connecting…')
      : state.publicRelayConfigured
        ? t('components.mobile.gateways.computerLocal', 'Public relay is off.')
        : t(
            'components.mobile.gateways.unconfigured',
            'No public relay is configured. You can link your own cloud gateway below.'
          )
  const row = 'flex items-start gap-3 px-3 py-2.5'
  const icon = 'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md bg-muted'
  const dot = (on: boolean): React.JSX.Element => (
    <span
      aria-hidden
      className={cn(
        'mr-1.5 inline-block size-1.5 rounded-full align-middle',
        on ? 'bg-emerald-500' : 'bg-muted-foreground/40'
      )}
    />
  )

  return (
    <section className={cn('text-left', className)}>
      <h3 className="text-sm font-medium">{t('components.mobile.gateways.title', 'Gateways')}</h3>
      <p className="mt-0.5 text-xs text-muted-foreground">
        {t(
          'components.mobile.gateways.subtitle',
          'Manage gateway connections separately from phone pairing.'
        )}
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        {state.offlineAlertsEnrolled
          ? t('components.mobile.gateways.alertsOn', 'Offline alerts are enrolled.')
          : t('components.mobile.gateways.alertsOff', 'Offline alerts are not enrolled.')}
      </p>
      <div className="mt-2 divide-y divide-border rounded-lg border border-border">
        <div className={row}>
          <div className={icon}>
            <Monitor className="size-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm">
              {t('components.mobile.gateways.computer', 'This computer')}
            </div>
            <p className="text-xs text-muted-foreground">
              {dot(internetOn && (cloud?.connected ?? state.link?.connected ?? false))}
              {computerMeta}
            </p>
          </div>
          {state.publicRelayConfigured && !cloud && (
            <label className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
              {t('components.mobile.gateways.internet', 'Internet access')}
              <Switch
                checked={internetOn}
                disabled={busy}
                aria-label={t('components.mobile.gateways.internet', 'Internet access')}
                onCheckedChange={(enabled) =>
                  run(
                    { action: 'public', enabled },
                    t(
                      'components.mobile.gateways.internetFailed',
                      'Could not change internet access. Check this computer’s connection and try again.'
                    )
                  )
                }
              />
            </label>
          )}
        </div>
        <div className={row}>
          <div className={icon}>
            <Cloud className="size-4" />
          </div>
          {cloud ? (
            <>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm">
                  {t('components.mobile.gateways.cloudLinked', 'Cloud gateway: {{value0}}', {
                    value0: cloud.relayLabel
                  })}
                </div>
                <p className="text-xs text-muted-foreground">
                  {dot(cloud.connected)}
                  {cloud.connected
                    ? t('components.mobile.gateways.cloudConnected', 'Connected.')
                    : t(
                        'components.mobile.gateways.cloudReconnecting',
                        'Not connected. Reconnecting…'
                      )}
                </p>
              </div>
              <button
                type="button"
                className="shrink-0 rounded-md border border-border px-2 py-1 text-xs hover:bg-muted disabled:opacity-50"
                disabled={busy}
                onClick={() =>
                  run(
                    { action: 'leave' },
                    t(
                      'components.mobile.gateways.leaveFailed',
                      'Could not unlink the cloud gateway.'
                    )
                  )
                }
              >
                {t('components.mobile.gateways.leave', 'Unlink')}
              </button>
            </>
          ) : (
            <div className="min-w-0 flex-1">
              <div className="text-sm">
                {t('components.mobile.gateways.cloud', 'Cloud gateway (optional)')}
              </div>
              <p className="text-xs text-muted-foreground">
                {t(
                  'components.mobile.gateways.cloudHint',
                  'A second gateway on a server of yours. It stays available when this computer is offline. Paste the link code it printed.'
                )}
              </p>
              <div className="mt-1.5 flex gap-2">
                <input
                  className="min-w-0 flex-1 rounded-md border border-border bg-transparent px-2 py-1 font-mono text-xs"
                  value={code}
                  disabled={busy}
                  spellCheck={false}
                  placeholder="knotport-gateway-link:…"
                  aria-label={t('components.mobile.gateways.code', 'Link code')}
                  onChange={(event) => setCode(event.target.value)}
                />
                <button
                  type="button"
                  className="shrink-0 rounded-md border border-border px-2 py-1 text-xs hover:bg-muted disabled:opacity-50"
                  disabled={busy || code.trim().length === 0}
                  onClick={() =>
                    run(
                      { action: 'join', code: code.trim() },
                      t(
                        'components.mobile.gateways.joinFailed',
                        'Could not link to the cloud gateway. Check the code and try again.'
                      ),
                      () => setCode('')
                    )
                  }
                >
                  {t('components.mobile.gateways.join', 'Link')}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
