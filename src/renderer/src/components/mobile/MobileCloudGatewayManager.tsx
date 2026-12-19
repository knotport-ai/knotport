import { cloudGatewayCopy, type View } from './cloud-gateway-copy'
import { ChevronRight, Code2, Link2, Plus, Server } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { gatewayReach } from '../../../../shared/gateway/cloud-gateway-install'
import { Button } from '../ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '../ui/dialog'
import { Input } from '../ui/input'
import { MobileCloudGatewayList } from './MobileCloudGatewayList'
import { MobileCloudGatewaySetup } from './MobileCloudGatewaySetup'

type GatewayLink = typeof window.api.mobile.gatewayLink
export type MobileGatewayStatus = Extract<Awaited<ReturnType<GatewayLink>>, { ok: true }>
export type RunGatewayAction = (
  request: Parameters<GatewayLink>[0],
  failure: string,
  options?: { routeChanged?: boolean; row?: string; message?: string }
) => Promise<void>
export function MobileCloudGatewayManager({
  status,
  busy,
  onBusyChange,
  onStatus,
  trigger
}: {
  status: MobileGatewayStatus
  busy: boolean
  onBusyChange: (busy: boolean) => void
  onStatus: (status: MobileGatewayStatus, routeChanged: boolean) => void
  /** A compact surface (the Phone popover footer) supplies its own quiet trigger in place of the Cloud route row. */
  trigger?: React.ReactElement
}): React.JSX.Element {
  const t = useTranslate()
  const fieldId = useId()
  const titleRef = useRef<HTMLHeadingElement>(null)
  const [open, setOpen] = useState(false)
  const [view, setView] = useState<View>({ kind: 'list' })
  const [entry, setEntry] = useState('')
  const [workingGateway, setWorkingGateway] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    if (open && (view.kind === 'list' || view.kind === 'add' || view.kind === 'server')) {
      titleRef.current?.focus()
    }
  }, [open, view.kind])

  const current = status.link
  const managed = current && !current.open ? current : null
  const hasAddress = status.publicUrl !== null
  const dialingAddress = status.publicAccess && hasAddress && !current
  const activateNew = !current && !dialingAddress
  const reach = current ? gatewayReach(current.url) : null
  const reachHint =
    reach === 'tailscale'
      ? t('components.mobile.gateways.design.tailscale', 'Requires the same Tailscale network')
      : reach === 'private'
        ? t('components.mobile.gateways.design.private', 'Requires the same private network')
        : null
  const {
    remove,
    settleFailure,
    add,
    connecting,
    addressLabel,
    addressMethod,
    addedNote,
    addressFailed,
    reasonMessages,
    codeMethod,
    installMethod,
    title,
    description
  } = cloudGatewayCopy(t, view, activateNew, current?.relayGatewayId)

  const go = (next: View, initialEntry = ''): void => {
    setError(null)
    setNotice(null)
    setEntry(initialEntry)
    setView(next)
  }
  const goBack = (): void => {
    const fromSetup =
      view.kind === 'code' || view.kind === 'server' || (view.kind === 'address' && !view.editing)
    go({ kind: fromSetup ? 'add' : 'list' })
  }
  const run: RunGatewayAction = async (
    request,
    failure,
    { routeChanged = true, row, message } = {}
  ) => {
    onBusyChange(true)
    setWorkingGateway(row ?? null)
    setError(null)
    setNotice(null)
    try {
      const result = await window.api.mobile.gatewayLink(request)
      if (!result.ok) {
        setError((result.reason && reasonMessages[result.reason]) || failure)
        return
      }
      onStatus(result, routeChanged)
      go({ kind: 'list' })
      setNotice(message ?? null)
    } catch {
      setError(failure)
    } finally {
      setWorkingGateway(null)
      onBusyChange(false)
    }
  }

  const stateLabel = current?.connected
    ? t('components.mobile.gateways.design.connected', 'Connected')
    : current || dialingAddress
      ? connecting
      : t('components.mobile.gateways.design.noGateway', 'No gateway in use')
  const indicator = (
    <span className="inline-flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
      <span
        aria-hidden="true"
        className={cn(
          'size-1.5 rounded-full bg-status-dot-neutral',
          current?.connected && 'bg-status-dot-success',
          !current?.connected && (current || dialingAddress) && 'bg-status-dot-warning'
        )}
      />
      {stateLabel}
    </span>
  )
  const method = (
    label: string,
    detail: string,
    icon: ReactNode,
    next: View
  ): React.JSX.Element => (
    <button
      type="button"
      className="flex w-full items-center gap-3 rounded-lg p-3 text-left transition-colors hover:bg-muted/70 focus-visible:outline-2 focus-visible:outline-ring"
      onClick={() => go(next)}
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{label}</span>
        <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">{detail}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    </button>
  )

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) {
          setOpen(next)
          go({ kind: 'list' })
        }
      }}
    >
      {trigger ? (
        <DialogTrigger asChild>{trigger}</DialogTrigger>
      ) : (
        <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="min-w-0 flex-1 basis-32">
            <p className="text-sm font-medium">
              {t('components.mobile.gateways.design.route', 'Cloud route')}
            </p>
            <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              {current ? (
                <span
                  className="max-w-full truncate text-xs text-foreground/80"
                  title={current.relayLabel}
                >
                  {current.relayLabel}
                </span>
              ) : null}
              {indicator}
            </div>
            {reachHint ? <p className="mt-1 text-xs text-muted-foreground">{reachHint}</p> : null}
          </div>
          <DialogTrigger asChild>
            <Button type="button" variant="outline" size="sm" disabled={busy}>
              {t('components.mobile.gateways.design.manage', 'Manage gateways')}
            </Button>
          </DialogTrigger>
        </div>
      )}
      <DialogContent
        size="list"
        scrollable
        busy={busy}
        onEscapeKeyDown={(event) => {
          if (view.kind !== 'list') {
            event.preventDefault()
            goBack()
          }
        }}
      >
        <DialogHeader>
          <DialogTitle ref={titleRef} tabIndex={-1}>
            {title}
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {error && (view.kind === 'list' || view.kind === 'remove') ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        {view.kind === 'list' ? (
          <>
            <MobileCloudGatewayList
              status={status}
              busy={busy}
              workingGateway={workingGateway}
              indicator={indicator}
              run={run}
              onRemove={(id, name) => go({ kind: 'remove', id, name })}
              onEditAddress={(url) => go({ kind: 'address', editing: true }, url)}
            />
            {notice ? (
              <p className="text-xs text-muted-foreground" role="status">
                {notice}
              </p>
            ) : null}
            <DialogFooter>
              <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>
                {t('components.mobile.gateways.design.done', 'Done')}
              </Button>
              <Button disabled={busy} onClick={() => go({ kind: 'add' })}>
                <Plus className="size-4" />
                {add}
              </Button>
            </DialogFooter>
          </>
        ) : null}
        {view.kind === 'add' ? (
          <>
            <div className="space-y-1">
              {method(
                codeMethod,
                t(
                  'components.mobile.gateways.design.codeChoice',
                  'Connect to a Knotport gateway that’s already running.'
                ),
                <Code2 className="size-4" aria-hidden="true" />,
                { kind: 'code' }
              )}
              {method(
                installMethod,
                t(
                  'components.mobile.gateways.design.installChoice',
                  'Set up a gateway on a Linux server you can reach over SSH.'
                ),
                <Server className="size-4" aria-hidden="true" />,
                { kind: 'server' }
              )}
              {!managed && !hasAddress && !current?.open
                ? method(
                    addressMethod,
                    t(
                      'components.mobile.gateways.design.addressChoice',
                      'Use an existing gateway that accepts connections by address.'
                    ),
                    <Link2 className="size-4" aria-hidden="true" />,
                    { kind: 'address', editing: false }
                  )
                : null}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={goBack}>
                {t('components.mobile.gateways.design.back', 'Back')}
              </Button>
            </DialogFooter>
          </>
        ) : null}
        {view.kind === 'code' || view.kind === 'address' ? (
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault()
              if (busy || !entry.trim()) {
                return
              }
              if (view.kind === 'code') {
                void run(
                  { action: 'join', code: entry.trim(), activate: activateNew },
                  t(
                    'components.mobile.gateways.joinFailed',
                    'Could not link to the cloud gateway. A code works once and for 10 minutes; get a new one and try again.'
                  ),
                  { routeChanged: activateNew, message: addedNote }
                )
              } else {
                void run({ action: 'public', enabled: true, address: entry.trim() }, addressFailed)
              }
            }}
          >
            <div className="space-y-1.5">
              <label className="text-sm font-medium" htmlFor={fieldId}>
                {view.kind === 'code'
                  ? t('components.mobile.gateways.code', 'Link code')
                  : addressLabel}
              </label>
              <Input
                key={view.kind}
                id={fieldId}
                value={entry}
                autoFocus
                disabled={busy}
                onChange={(event) => setEntry(event.target.value)}
                spellCheck={false}
                autoCapitalize="off"
                autoComplete="off"
                placeholder={
                  view.kind === 'code'
                    ? t('components.mobile.gateways.codeExample', 'knotport-gateway-link:…')
                    : t('components.mobile.gateways.hostExample', 'gateway.example.com')
                }
              />
            </div>
            {error ? (
              <p className="text-sm text-destructive" role="alert">
                {error}
              </p>
            ) : null}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={goBack}>
                {t('components.mobile.gateways.design.back', 'Back')}
              </Button>
              <Button type="submit" disabled={busy || !entry.trim()}>
                {busy
                  ? connecting
                  : view.kind === 'address' || activateNew
                    ? t('components.mobile.gateways.design.connect', 'Connect')
                    : t('components.mobile.gateways.management.saveGateway', 'Save gateway')}
              </Button>
            </DialogFooter>
          </form>
        ) : null}
        {view.kind === 'server' ? (
          <MobileCloudGatewaySetup
            busy={busy}
            activate={activateNew}
            onBack={goBack}
            onInstallingChange={onBusyChange}
            onInstalled={async () => {
              const next = await window.api.mobile
                .gatewayLink({ action: 'status' })
                .catch(() => undefined)
              if (next?.ok) {
                onStatus(next, activateNew)
              }
              go({ kind: 'list' })
              setNotice(addedNote)
            }}
          />
        ) : null}
        {view.kind === 'remove' ? (
          <DialogFooter>
            <Button variant="outline" autoFocus disabled={busy} onClick={goBack}>
              {t('components.mobile.gateways.setup.cancel', 'Cancel')}
            </Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() =>
                void run(
                  { action: 'settle', gatewayId: view.id, choice: 'remove' },
                  settleFailure,
                  { routeChanged: current?.relayGatewayId === view.id }
                )
              }
            >
              {busy ? t('components.mobile.gateways.design.removing', 'Removing…') : remove}
            </Button>
          </DialogFooter>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
