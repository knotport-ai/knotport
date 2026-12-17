import type { GatewayLinkFailureReason } from '../../../../shared/gateway/gateway-link-v1'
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
type View =
  | { kind: 'list' | 'add' | 'server' | 'code' }
  | { kind: 'address'; editing: boolean }
  | { kind: 'remove'; id: string; name: string }

export function MobileCloudGatewayManager({
  status,
  busy,
  onBusyChange,
  onStatus
}: {
  status: MobileGatewayStatus
  busy: boolean
  onBusyChange: (busy: boolean) => void
  onStatus: (status: MobileGatewayStatus, routeChanged: boolean) => void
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
  const remove = t('components.mobile.gateways.former.remove', 'Remove')
  const settleFailure = t(
    'components.mobile.gateways.former.settleFailed',
    'Could not update that gateway. Try again.'
  )
  const add = t('components.mobile.gateways.management.add', 'Add gateway')
  const connecting = t('components.mobile.gateways.connecting', 'Connecting…')
  const editAddress = t('components.mobile.gateways.management.editAddress', 'Edit address')
  const addressLabel = t('components.mobile.gateways.address', 'Gateway address')
  const addressMethod = t('components.mobile.gateways.design.addressMethod', 'Connect by address')
  const addHint = activateNew
    ? t('components.mobile.gateways.design.firstAdd', 'The gateway connects as soon as you add it.')
    : t(
        'components.mobile.gateways.design.nextAdd',
        'New gateways are saved so you can switch when you’re ready.'
      )
  const addedNote = t('components.mobile.gateways.design.added', 'Gateway added.')
  const addressFailed = t(
    'components.mobile.gateways.design.addressFailed',
    'Couldn’t connect. Check the address and that the gateway accepts connections without a link code.'
  )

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
  const reasonMessages: Partial<Record<GatewayLinkFailureReason, string>> = {
    invalid_code: t(
      'components.mobile.gateways.failure.invalidCode',
      'That is not a valid gateway link code. Copy the whole code the cloud gateway printed.'
    ),
    expired_code: t(
      'components.mobile.gateways.failure.expiredCode',
      'That link code has expired or was already used. Ask the cloud gateway for a new one.'
    ),
    self_link: t(
      'components.mobile.gateways.failure.selfLink',
      'A gateway cannot be linked to itself.'
    ),
    wrong_gateway: t(
      'components.mobile.gateways.failure.wrongGateway',
      'The cloud gateway that answered does not match this link.'
    ),
    insecure_address: t(
      'components.mobile.gateways.failure.insecureAddress',
      'Use a secure (wss://) address for public gateways.'
    ),
    address_required: t(
      'components.mobile.gateways.failure.addressRequired',
      'Enter the address of a gateway first.'
    ),
    requires_code: t(
      'components.mobile.gateways.failure.requiresCode',
      'That gateway requires a link code. Choose Use a link code instead.'
    ),
    relay_full: t(
      'components.mobile.gateways.failure.relayFull',
      'That gateway is carrying as many computers as it allows.'
    ),
    unknown_link: t(
      'components.mobile.gateways.failure.unknownLink',
      'The cloud gateway no longer recognizes this link. Add it again with a new code.'
    ),
    not_saved: t(
      'components.mobile.gateways.failure.notSaved',
      'That gateway is no longer saved on this computer.'
    )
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

  const codeMethod = t('components.mobile.gateways.setup.existing', 'Use a link code')
  const installMethod = t('components.mobile.gateways.design.install', 'Install on a server')
  const title =
    view.kind === 'remove'
      ? t('components.mobile.gateways.management.removeTitle', 'Remove “{{name}}”?', {
          name: view.name
        })
      : view.kind === 'code'
        ? codeMethod
        : view.kind === 'server'
          ? installMethod
          : view.kind === 'address'
            ? view.editing
              ? editAddress
              : addressMethod
            : view.kind === 'add'
              ? add
              : t('components.mobile.gateways.management.title', 'Cloud gateways')
  const description =
    view.kind === 'remove'
      ? current?.relayGatewayId === view.id
        ? t(
            'components.mobile.gateways.design.removeActive',
            'This computer will disconnect from the gateway and remove it from its list. Other devices can keep using it.'
          )
        : t(
            'components.mobile.gateways.management.removeSaved',
            'This computer will forget the gateway. Other devices can keep using it.'
          )
      : view.kind === 'code'
        ? t(
            'components.mobile.gateways.design.codeHint',
            'Paste a code from an existing Knotport cloud gateway. Codes expire after 10 minutes.'
          )
        : view.kind === 'server'
          ? t(
              'components.mobile.gateways.design.installHint',
              'Knotport connects to your Linux server over SSH and prepares the gateway.'
            )
          : view.kind === 'address'
            ? t(
                'components.mobile.gateways.design.addressHint',
                'Enter a domain or IP address for a gateway that allows connections without a code.'
              )
            : view.kind === 'add'
              ? addHint
              : t(
                  'components.mobile.gateways.design.manageHint',
                  'Choose the gateway this computer uses when your phone cannot connect directly.'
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
                  view.kind === 'code' ? 'knotport-gateway-link:…' : 'gateway.example.com'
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
