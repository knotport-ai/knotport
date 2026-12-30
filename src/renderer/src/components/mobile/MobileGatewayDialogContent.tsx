import { Cloud, Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '../ui/button'
import {
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '../ui/dialog'
import {
  gatewayAddressFailure,
  gatewayFailureMessage,
  gatewaySettleFailure,
  gatewayViewDescription,
  gatewayViewTitle,
  type View
} from './cloud-gateway-copy'
import { gatewayDisplayAddress, hasAnyGateway } from './gateway-entry'
import { gatewayHealthDetail, gatewayServiceName } from './gateway-service-health-copy'
import type {
  GatewayActionError,
  MobileGatewayStatus,
  RunGatewayAction
} from './mobile-gateway-status'
import { MobileCloudGatewayList } from './MobileCloudGatewayList'
import { MobileCloudGatewaySetup } from './MobileCloudGatewaySetup'
import { MobileGatewayAddressForm } from './MobileGatewayAddressForm'
import { MobileGatewayAddView } from './MobileGatewayAddView'
import { MobileGatewayLinkCodeForm } from './MobileGatewayLinkCodeForm'
import { MobileGatewayServiceKeyForm } from './MobileGatewayServiceKeyForm'
import { GatewayServiceIndicator, GatewayServiceRow } from './MobileGatewayServiceRow'
import { MobileGatewayServiceView } from './MobileGatewayServiceView'
import { TextWithCode } from './TextWithCode'
import { useGatewayServiceHealth } from './use-gateway-service-health'
import { useGatewayServiceSwitch } from './use-gateway-service-switch'

const PUBLIC_LINKS_SETTING = 'KNOTPORT_GATEWAY_PUBLIC_LINKS=1'
/** Views whose form takes the focus itself. */
const FORM_VIEWS: readonly View['kind'][] = [
  'code',
  'address',
  'service-key',
  'remove',
  'remove-address'
]

type Notice = { text: string; undoTurnOff?: boolean }

/** The Gateways dialog's pages. Remounted for each opening, so nothing typed or shown carries over. */
export function MobileGatewayDialogContent({
  status,
  busy: linkBusy,
  onBusyChange,
  onStatus,
  onClose,
  indicator
}: {
  status: MobileGatewayStatus
  busy: boolean
  onBusyChange: (busy: boolean) => void
  onStatus: (status: MobileGatewayStatus, routeChanged: boolean) => void
  onClose: () => void
  /** How the gateway in use is doing. */
  indicator: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const titleRef = useRef<HTMLHeadingElement>(null)
  const health = useGatewayServiceHealth()
  const { service } = health
  const serviceSwitch = useGatewayServiceSwitch()
  const busy = linkBusy || serviceSwitch.working
  const empty = !hasAnyGateway(status, service)
  const [firstView] = useState<View['kind'] & ('add' | 'list')>(empty ? 'add' : 'list')
  const [view, setView] = useState<View>({ kind: firstView })
  const [workingGateway, setWorkingGateway] = useState<string | null>(null)
  const [error, setError] = useState<GatewayActionError | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)

  const current = status.link
  const managed = current && !current.open ? current : null
  const activateNew = !current && !(status.publicAccess && status.publicUrl !== null)
  const addedNote = t('components.mobile.gateways.design.added', 'Gateway added.')

  useEffect(() => {
    if (!FORM_VIEWS.includes(view.kind)) {
      titleRef.current?.focus()
    }
  }, [view.kind])

  const go = (next: View, message: Notice | null = null): void => {
    setError(null)
    setNotice(message)
    setView(next)
  }
  const goBack = (): void => {
    switch (view.kind) {
      case 'code':
      case 'server':
        return go({ kind: 'add' })
      case 'address':
        return go({ kind: view.editing ? 'list' : 'add' })
      case 'service-key':
        return go({ kind: view.editing ? 'service' : 'add' })
      case 'service':
        return go({ kind: service.host === null ? 'add' : 'list' })
      case 'add':
        // An empty list has nothing to go back to.
        return empty ? onClose() : go({ kind: 'list' })
      case 'list':
      case 'remove':
      case 'remove-address':
        return go({ kind: 'list' })
    }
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
        setError({
          text: gatewayFailureMessage(result.reason, t) ?? failure,
          needsCode: result.reason === 'requires_code'
        })
        return
      }
      onStatus(result, routeChanged)
      go({ kind: 'list' }, message ? { text: message } : null)
    } catch {
      setError({ text: failure, needsCode: false })
    } finally {
      setWorkingGateway(null)
      onBusyChange(false)
    }
  }

  const turnOff = async (): Promise<void> => {
    const { official } = service
    const opened = health.kind !== 'not-available'
    await serviceSwitch.turnOff()
    go(
      { kind: 'list' },
      {
        text: !official
          ? t(
              'components.mobile.gateways.service.removed',
              'This computer no longer uses the gateway service.'
            )
          : current
            ? t('components.mobile.gateways.service.turnedOffShort', 'Knotport Gateway is off.')
            : t(
                'components.mobile.gateways.service.turnedOff',
                'Knotport Gateway is off. Phones reach this computer on the same network only.'
              ),
        undoTurnOff: official && opened
      }
    )
  }
  const turnBackOn = async (): Promise<void> => {
    const refusal = await serviceSwitch.turnOn()
    setNotice(null)
    const text = refusal && gatewayHealthDetail(refusal, gatewayServiceName(true, t), t)
    setError(text ? { text, needsCode: false } : null)
  }
  const readyNote: Notice = {
    text: t(
      'components.mobile.gateways.service.readyDetail',
      'On. Connects when needed. Phones paired before turning this on stay on the same network until paired again.'
    )
  }
  const description = gatewayViewDescription(t, view, service, {
    activateNew,
    activeId: current?.relayGatewayId
  })
  const removing = (onRemove: () => void): React.JSX.Element => (
    <DialogFooter>
      <Button variant="outline" autoFocus disabled={busy} onClick={goBack}>
        {t('components.mobile.gateways.setup.cancel', 'Cancel')}
      </Button>
      <Button
        variant="destructive"
        busy={busy}
        busyLabel={t('components.mobile.gateways.design.removing', 'Removing…')}
        onClick={onRemove}
      >
        {t('components.mobile.gateways.former.remove', 'Remove')}
      </Button>
    </DialogFooter>
  )

  return (
    <DialogContent
      size="list"
      surface="solid"
      // Above the Pair phone popover (z-60) it opens over, below its own row menus.
      overlayClassName="z-[61]"
      className="z-[61]"
      steadyTop
      busy={busy}
      onEscapeKeyDown={(event) => {
        if (view.kind !== firstView) {
          event.preventDefault()
          goBack()
        }
      }}
    >
      <DialogHeader>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {view.kind === 'service' ? <Cloud className="size-5 shrink-0" aria-hidden /> : null}
          <DialogTitle ref={titleRef} tabIndex={-1} className="min-w-0 flex-1">
            {gatewayViewTitle(t, view, service)}
          </DialogTitle>
          {view.kind === 'service' && service.host !== null ? (
            <GatewayServiceIndicator health={health} />
          ) : null}
        </div>
        <DialogDescription>
          <TextWithCode text={description} codes={[PUBLIC_LINKS_SETTING, 'kgk_']} />
        </DialogDescription>
      </DialogHeader>
      {error &&
      (view.kind === 'list' || view.kind === 'remove' || view.kind === 'remove-address') ? (
        <p className="text-[13px] leading-relaxed text-destructive" role="alert">
          {error.text}
        </p>
      ) : null}
      {view.kind === 'list' ? (
        <>
          {service.host !== null ? (
            <div className="shadow-[inset_0_1px_0_var(--modal-tonal-hairline),inset_0_-1px_0_var(--modal-tonal-hairline)]">
              <GatewayServiceRow
                disabled={busy}
                onOpen={() => go({ kind: 'service' })}
                onTurnOff={() => void turnOff()}
              />
            </div>
          ) : null}
          <MobileCloudGatewayList
            status={status}
            busy={busy}
            workingGateway={workingGateway}
            indicator={indicator}
            run={run}
            onRemove={(id, name) => go({ kind: 'remove', id, name })}
            onRemoveAddress={(url, active) =>
              go({ kind: 'remove-address', address: gatewayDisplayAddress(url), active })
            }
            onEditAddress={(url) => go({ kind: 'address', editing: true, url })}
          />
          {empty ? (
            <p className="py-3 text-[13px] leading-relaxed text-muted-foreground shadow-[inset_0_1px_0_var(--modal-tonal-hairline)]">
              {t(
                'components.mobile.gateways.design.empty',
                'No gateways yet. Your phone reaches this computer on the same network. Add a gateway to reach it from anywhere.'
              )}
            </p>
          ) : null}
          {notice ? (
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-xs leading-relaxed text-muted-foreground">
              <p role="status">{notice.text}</p>
              {notice.undoTurnOff ? (
                <Button
                  type="button"
                  variant="link-quiet"
                  size="inlineText"
                  disabled={busy}
                  onClick={() => void turnBackOn()}
                >
                  {t('components.mobile.gateways.service.turnBackOn', 'Turn back on')}
                </Button>
              ) : null}
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={onClose}>
              {t('components.mobile.gateways.design.done', 'Done')}
            </Button>
            <Button disabled={busy} onClick={() => go({ kind: 'add' })}>
              <Plus className="size-4" />
              {t('components.mobile.gateways.management.add', 'Add gateway')}
            </Button>
          </DialogFooter>
        </>
      ) : null}
      {view.kind === 'add' ? (
        <MobileGatewayAddView
          serviceSaved={service.host !== null}
          addressAllowed={!managed && !current?.open && status.publicUrl === null}
          onChoose={go}
          onBack={goBack}
        />
      ) : null}
      {view.kind === 'code' ? (
        <MobileGatewayLinkCodeForm
          busy={busy}
          error={error}
          activateNew={activateNew}
          addedNote={addedNote}
          run={run}
          onBack={goBack}
        />
      ) : null}
      {view.kind === 'address' ? (
        <MobileGatewayAddressForm
          initialAddress={view.url ?? ''}
          busy={busy}
          error={error}
          connect={managed === null}
          addressFailed={gatewayAddressFailure(t)}
          run={run}
          onUseCode={() => go({ kind: 'code' })}
          onBack={goBack}
        />
      ) : null}
      {view.kind === 'service' ? (
        <MobileGatewayServiceView
          health={health}
          notice={notice?.text ?? null}
          serviceSwitch={serviceSwitch}
          onTurnedOn={() => go({ kind: 'service' }, readyNote)}
          onTurnOff={() => void turnOff()}
          onEditCredentials={() => go({ kind: 'service-key', editing: true })}
          onBack={goBack}
        />
      ) : null}
      {view.kind === 'service-key' ? (
        <MobileGatewayServiceKeyForm
          savedAddress={view.editing ? service.host : null}
          serviceSwitch={serviceSwitch}
          onSaved={() => go({ kind: 'service' }, view.editing ? null : readyNote)}
          onBack={goBack}
        />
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
            go({ kind: 'list' }, { text: addedNote })
          }}
        />
      ) : null}
      {view.kind === 'remove'
        ? removing(
            () =>
              void run(
                { action: 'settle', gatewayId: view.id, choice: 'remove' },
                gatewaySettleFailure(t),
                { routeChanged: current?.relayGatewayId === view.id }
              )
          )
        : null}
      {view.kind === 'remove-address'
        ? removing(
            () =>
              void run({ action: 'public', enabled: false, clear: true }, gatewaySettleFailure(t), {
                routeChanged: view.active
              })
          )
        : null}
    </DialogContent>
  )
}
