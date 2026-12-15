import { Cloud, Monitor } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { Switch } from '../ui/switch'
import { gatewayReach } from '../../../../shared/gateway/cloud-gateway-install'
import { MobileCloudGatewaySetup } from './MobileCloudGatewaySetup'

type Result = Awaited<ReturnType<typeof window.api.mobile.gatewayLink>>
const action =
  'shrink-0 rounded-md border border-border px-2 py-0.5 text-xs hover:bg-muted disabled:opacity-50'
/** Addresses read without the usual wss://; another scheme stays visible. */
const shown = (url: string): string => url.replace(/^wss:\/\//, '')

type Action = Parameters<typeof window.api.mobile.gatewayLink>[0]

/** The one place gateways are managed: this computer's reach from the internet, and the owner's
 *  cloud gateway. Shown beside pairing codes and in Settings, and hidden while the gateway is off. */
export function MobileGatewayPanel({
  onChanged,
  className
}: {
  /** Invalidate offers when the selected gateway changes. */
  onChanged?: () => void
  className?: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const [state, setState] = useState<Extract<Result, { ok: true }> | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  /** Choosing another cloud gateway; the linked one stays until the new one is linked. */
  const [replacing, setReplacing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** The gateway address being entered; null while the form is closed. */
  const [address, setAddress] = useState<string | null>(null)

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

  const run = useCallback((request: Action, failure: string): void => {
    revision.current += 1
    setBusy(true)
    setError(null)
    void window.api.mobile
      .gatewayLink(request)
      .then((result) => {
        if (result.ok) {
          setState(result)
          setAddress(null)
          setReplacing(false)
        } else {
          setError(failure)
        }
      })
      .catch(() => setError(failure))
      .finally(() => setBusy(false))
  }, [])

  if (state === undefined) {
    return null
  }
  // An address entered for internet access only carries this computer; a linked gateway is the
  // owner's cloud gateway.
  const cloud = state.link !== null && !state.link.open ? state.link : null
  const internetOn = cloud !== null || state.publicAccess
  const reach = gatewayReach((cloud ?? state.link)?.url ?? '')
  const computerMeta = state.link?.connected
    ? reach === 'tailscale' && state.link
      ? t(
          'components.mobile.gateways.computerTailscale',
          'Reachable through your gateway while your phone is connected to the same Tailscale network.'
        )
      : reach === 'private' && state.link
        ? t(
            'components.mobile.gateways.computerPrivate',
            'Reachable through your gateway while your phone is on the same private network.'
          )
        : cloud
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
  const connectTo = (value: string): void =>
    run(
      { action: 'public', enabled: true, address: value },
      t(
        'components.mobile.gateways.addressFailed',
        'Could not connect through that gateway. Check the address. If the gateway needs a link code, use “Use a link code” below.'
      )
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

  const setup = (
    <MobileCloudGatewaySetup
      busy={busy}
      onJoin={(code) =>
        run(
          { action: 'join', code },
          t(
            'components.mobile.gateways.joinFailed',
            'Could not link to the cloud gateway. A code works once and for 10 minutes; get a new one and try again.'
          )
        )
      }
      onInstalled={() => {
        const request = ++revision.current
        setReplacing(false)
        void window.api.mobile
          .gatewayLink({ action: 'status' })
          .then((result) => request === revision.current && result.ok && setState(result))
          .catch(() => undefined)
      }}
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
            <div className="flex min-h-6 items-center justify-between gap-2">
              <span className="text-sm">
                {t('components.mobile.gateways.computer', 'This computer')}
              </span>
              {!state.publicUrl && !internetOn ? (
                <button
                  type="button"
                  className={action}
                  disabled={busy}
                  onClick={() => setAddress('')}
                >
                  {t('components.mobile.gateways.address', 'Gateway address')}
                </button>
              ) : (
                <label className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
                  {t('components.mobile.gateways.internet', 'Internet access')}
                  <Switch
                    checked={internetOn}
                    disabled={busy || cloud !== null}
                    aria-label={t('components.mobile.gateways.internet', 'Internet access')}
                    onCheckedChange={(enabled) => {
                      if (!enabled) {
                        run(
                          { action: 'public', enabled },
                          t(
                            'components.mobile.gateways.internetFailed',
                            'Could not change internet access. Check this computer’s connection and try again.'
                          )
                        )
                      } else if (state.publicUrl) {
                        connectTo(state.publicUrl)
                      } else {
                        setAddress('')
                      }
                    }}
                  />
                </label>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              {dot(internetOn && (cloud?.connected ?? state.link?.connected ?? false))}
              {computerMeta}
            </p>
            {cloud ? null : address !== null ? (
              <form
                className="mt-2 flex flex-wrap items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault()
                  if (address.trim()) {
                    connectTo(address.trim())
                  }
                }}
              >
                <input
                  className="min-w-40 flex-1 rounded-md border border-border bg-transparent px-2 py-1 text-xs disabled:opacity-50"
                  value={address}
                  disabled={busy}
                  spellCheck={false}
                  autoCapitalize="off"
                  autoFocus
                  placeholder="gateway.example.com"
                  aria-label={t('components.mobile.gateways.address', 'Gateway address')}
                  onChange={(event) => setAddress(event.target.value)}
                />
                <button type="submit" className={action} disabled={busy || address.trim() === ''}>
                  {t('components.mobile.gateways.join', 'Link')}
                </button>
                <button
                  type="button"
                  className={action}
                  disabled={busy}
                  onClick={() => {
                    setAddress(null)
                    setError(null)
                  }}
                >
                  {t('components.mobile.gateways.setup.cancel', 'Cancel')}
                </button>
              </form>
            ) : state.publicUrl ? (
              <div className="mt-1.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="min-w-0 truncate" title={state.publicUrl}>
                  {t('components.mobile.gateways.addressIs', 'Gateway: {{value0}}', {
                    value0: shown(state.publicUrl)
                  })}
                </span>
                <button
                  type="button"
                  className={action}
                  disabled={busy}
                  onClick={() => setAddress(shown(state.publicUrl ?? ''))}
                >
                  {t('components.mobile.gateways.change', 'Change')}
                </button>
              </div>
            ) : null}
          </div>
        </div>
        <div className={row}>
          <div className={icon}>
            <Cloud className="size-4" />
          </div>
          {cloud ? (
            <div className="min-w-0 flex-1">
              <div className="flex min-h-6 flex-wrap items-center justify-between gap-x-2 gap-y-1">
                <span className="max-w-full truncate text-sm" title={cloud.relayLabel}>
                  {t('components.mobile.gateways.cloudLinked', 'Cloud gateway: {{value0}}', {
                    value0: cloud.relayLabel
                  })}
                </span>
                <div className="flex shrink-0 gap-1.5">
                  <button
                    type="button"
                    className={action}
                    disabled={busy}
                    aria-expanded={replacing}
                    onClick={() => setReplacing((open) => !open)}
                  >
                    {t('components.mobile.gateways.change', 'Change')}
                  </button>
                  <button
                    type="button"
                    className={action}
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
                </div>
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
              {replacing ? setup : null}
            </div>
          ) : (
            <div className="min-w-0 flex-1">
              <div className="text-sm">
                {t('components.mobile.gateways.cloud', 'Cloud gateway (optional)')}
              </div>
              <p className="text-xs text-muted-foreground">
                {t(
                  'components.mobile.gateways.cloudHint',
                  'Set up a gateway on your server or use a link code.'
                )}
              </p>
              {setup}
            </div>
          )}
        </div>
      </div>
      {error ? (
        <p className="mt-2 text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  )
}
