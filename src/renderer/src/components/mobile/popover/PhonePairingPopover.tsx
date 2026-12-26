import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { KnotportKnotMark } from '@/components/icons/KnotportKnotMark'
import { Button } from '@/components/ui/button'
import { PopoverContent } from '@/components/ui/popover'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTranslate } from '@/i18n/use-translate'
import { extractOwnGatewayHost } from '../../../../../shared/remote-runtime/pairing/phone-route-policy'
import { useMobileGatewayStatus } from '../use-mobile-gateway-status'
import { RAIL_POPOVER_PLACEMENT } from '@/components/status-bar/popover/status-popover-placement'
import { PhoneInstallAppView } from './PhoneInstallAppView'
import { PhonePairDeviceTab } from './PhonePairDeviceTab'
import { PhonePairedDevicesTab } from './PhonePairedDevicesTab'
import { PhonePairingFooter } from './PhonePairingFooter'
import {
  setPhonePairingPopoverOpen,
  setPhonePairingPopoverTab,
  usePhonePairingPopoverState,
  type PhonePairingPopoverTab
} from './phone-pairing-popover-store'
import { usePhonePairedDevices } from './use-phone-paired-devices'
import { usePhonePairingSession } from './use-phone-pairing-session'

export const PHONE_PAIRING_POPOVER_ID = 'knotport-phone-pairing-popover'

const TAB_TRIGGER_CLASS =
  'min-w-0 transition-[background-color,color,box-shadow] duration-150 motion-reduce:transition-none'
const TAB_CONTENT_CLASS = 'scrollbar-sleek min-h-0 overflow-y-auto overscroll-contain'

function isPhonePairingPopoverTab(value: string): value is PhonePairingPopoverTab {
  return value === 'pair' || value === 'paired'
}

/**
 * Its body mounts only while the popover is open, so a pairing offer is minted only while someone can scan it and
 * closing the popover drops it with the session.
 */
function PhonePairingPopoverBody({ titleId }: { titleId: string }): React.JSX.Element {
  const t = useTranslate()
  const { tab, request } = usePhonePairingPopoverState()
  // The install view belongs to one visit to the Pair tab; a new request (Cmd-J, a toast) starts on the code again.
  const [installRequest, setInstallRequest] = useState<number | null>(null)
  const showingInstall = tab === 'pair' && installRequest === request
  const regenerateRef = useRef<() => void>(() => {})
  const onGatewayRouteChanged = useCallback(() => {
    regenerateRef.current()
  }, [])
  const gateway = useMobileGatewayStatus(onGatewayRouteChanged)
  const ownGatewayLink = gateway.status?.link ?? null
  const hasOwnGateway = Boolean(ownGatewayLink)
  const ownGatewayHost = extractOwnGatewayHost(ownGatewayLink?.url, ownGatewayLink?.relayLabel)
  const session = usePhonePairingSession({
    active: tab === 'pair' && !showingInstall,
    hasOwnGateway
  })
  const { beginPairingVisit, regeneratePairing } = session
  useEffect(() => {
    regenerateRef.current = regeneratePairing
  }, [regeneratePairing])
  const onDevicePaired = useCallback(() => {
    // The code on screen is spent; show the new phone and mint afresh next time Pair is in front.
    beginPairingVisit()
    setPhonePairingPopoverTab('paired')
  }, [beginPairingVisit])
  const paired = usePhonePairedDevices({ onDevicePaired })
  const count = paired.devices.length

  return (
    <div className="flex h-full flex-col p-1">
      <div className="flex h-6 shrink-0 items-center gap-2">
        <KnotportKnotMark className="size-4 text-popover-foreground" />
        <h2 id={titleId} className="text-[13px] font-semibold tracking-[-0.005em]">
          {t('components.mobile.popover.title', 'Pair phone')}
        </h2>
        <span className="flex-1" />
        {count > 0 ? (
          <span
            className="inline-flex h-5 items-center gap-[5px] rounded-full bg-modal-tonal-surface-hover px-2 text-xs text-muted-foreground"
            data-phone-paired-pill=""
          >
            <span className="size-1.5 rounded-full bg-status-success" aria-hidden />
            {t('components.mobile.popover.pairedCount', '{{count}} paired', { count })}
          </span>
        ) : null}
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-xs"
          aria-label={t('components.mobile.popover.close', 'Close')}
          title={t('components.mobile.popover.close', 'Close')}
          onClick={() => setPhonePairingPopoverOpen(false)}
        >
          <X />
        </Button>
      </div>
      <Tabs
        value={tab}
        onValueChange={(value) => {
          if (isPhonePairingPopoverTab(value)) {
            setPhonePairingPopoverTab(value)
          }
        }}
        className="mt-2.5 min-h-0 flex-1 gap-0"
      >
        <TabsList
          variant="tonal"
          size="segmented"
          className="grid w-full shrink-0 grid-cols-2"
          aria-label={t('components.mobile.popover.title', 'Pair phone')}
        >
          <TabsTrigger value="pair" className={TAB_TRIGGER_CLASS}>
            {t('components.mobile.popover.pairTab', 'Pair device')}
          </TabsTrigger>
          <TabsTrigger value="paired" className={TAB_TRIGGER_CLASS}>
            {paired.loadError && count === 0
              ? t('components.mobile.popover.pairedTabNoCount', 'Paired')
              : t('components.mobile.popover.pairedTab', 'Paired ({{count}})', { count })}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="pair" className={TAB_CONTENT_CLASS}>
          {showingInstall ? (
            <PhoneInstallAppView onBack={() => setInstallRequest(null)} />
          ) : (
            <PhonePairDeviceTab
              session={session}
              gatewayState={gateway}
              footer={<PhonePairingFooter tab="pair" onGetApp={() => setInstallRequest(request)} />}
            />
          )}
        </TabsContent>
        <TabsContent value="paired" className={TAB_CONTENT_CLASS}>
          <PhonePairedDevicesTab
            devices={paired.devices}
            loaded={paired.loaded}
            loadError={paired.loadError}
            retrying={paired.retrying}
            onRetry={paired.retryLoad}
            revokingDeviceIds={paired.revokingDeviceIds}
            hasOwnGateway={hasOwnGateway}
            ownGatewayHost={ownGatewayHost}
            relayBlocked={session.relayBlocked}
            onRevoke={paired.revokeDevice}
            onTaskAccessChange={paired.setTaskAccess}
            onRoutePolicyChange={paired.setRoutePolicy}
            footer={
              <PhonePairingFooter
                tab="paired"
                onPairAnother={() => {
                  setInstallRequest(null)
                  setPhonePairingPopoverTab('pair')
                }}
              />
            }
          />
        </TabsContent>
      </Tabs>
    </div>
  )
}

/** The anchored Phone pairing popover: it takes the control center's place. */
export function PhonePairingPopoverContent(
  focusReturn: Pick<
    React.ComponentProps<typeof PopoverContent>,
    'onInteractOutside' | 'onCloseAutoFocus'
  >
): React.JSX.Element {
  const titleId = useId()
  return (
    <PopoverContent
      id={PHONE_PAIRING_POPOVER_ID}
      {...RAIL_POPOVER_PLACEMENT}
      {...focusReturn}
      tone="status"
      wheelScroll
      aria-labelledby={titleId}
      data-phone-pairing-popover=""
      // Reserve the shell's height so end alignment cannot move the header as the active panel changes.
      className="h-[432px] max-h-[var(--radix-popover-content-available-height)] w-[380px] overflow-hidden"
    >
      <PhonePairingPopoverBody titleId={titleId} />
    </PopoverContent>
  )
}
