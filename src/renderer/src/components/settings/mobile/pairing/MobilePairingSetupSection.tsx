import { useId, useState, type ReactNode } from 'react'
import { ChevronDown, Loader2, QrCode, RefreshCw } from 'lucide-react'
import { Button } from '../../../ui/button'
import { Collapse } from '../../../ui/collapse'
import { NoticeSlot } from '../../../ui/notice-slot'
import { SwapLabel } from '../../../ui/swap-label'
import { useSettingsTargetReveal } from '../../section-layout/settings-target-highlight'
import { MOBILE_SETTING_ANCHORS } from '../mobile-pane-search'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../ui/tooltip'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { NetworkInterfacePicker } from '../../../mobile/NetworkInterfacePicker'
import type { PairingNetworkInterface } from '../../../../../../shared/remote-runtime/pairing/pairing-address-auto-selection'
import type { MobilePairingConnectionMode } from '../../../../../../shared/remote-runtime/pairing/mobile-pairing-connection-mode'

type MobilePairingSetupSectionProps = {
  connectionMode: MobilePairingConnectionMode
  /** False when Anywhere is selected but Relay cannot be committed yet. */
  canGenerate?: boolean
  /** Reveals the Relay address disclosure when a settings search matches it. */
  addressDisclosureForcedOpen?: boolean
  connectionPathControl: ReactNode
  /** The gateway reaches the phone from any network, so the address is only a faster local path. */
  gatewayManaged?: boolean
  networkInterfaces: PairingNetworkInterface[]
  customAddresses: readonly string[]
  selectedAddress: string | undefined
  selectedAddressIsCustom: boolean
  onSelectedAddressChange: (address: string) => void
  onCustomAddressSelect: (address: string) => void
  onCustomAddressRemove: (address: string) => void
  refreshingNetworkInterfaces: boolean
  onRefreshNetworkInterfaces: () => void
  loading: boolean
  hasQrCode: boolean
  showGenerateAction?: boolean
  onGenerateQr: () => void
}

export function MobilePairingSetupSection({
  connectionMode,
  canGenerate = true,
  addressDisclosureForcedOpen = false,
  connectionPathControl,
  gatewayManaged = false,
  networkInterfaces,
  customAddresses,
  selectedAddress,
  selectedAddressIsCustom,
  onSelectedAddressChange,
  onCustomAddressSelect,
  onCustomAddressRemove,
  refreshingNetworkInterfaces,
  onRefreshNetworkInterfaces,
  loading,
  hasQrCode,
  showGenerateAction = true,
  onGenerateQr
}: MobilePairingSetupSectionProps): React.JSX.Element {
  const t = useTranslate()
  const usingRelay = connectionMode === 'automatic'
  const [addressDisclosureOpen, setAddressDisclosureOpen] = useState(false)
  const addressControlsId = useId()
  const addressRevealRef = useSettingsTargetReveal<HTMLDivElement>(() =>
    setAddressDisclosureOpen(true)
  )
  // Render search/custom-address pickers outright; a collapse trigger cannot close pinned-open state.
  const addressDisclosurePinned = addressDisclosureForcedOpen || selectedAddressIsCustom
  // Keep Relay’s optional direct path available in a disclosure without dominating setup.
  const addressInDisclosure = usingRelay && !addressDisclosurePinned
  // Relay can use main’s default LAN endpoint; LAN-only requires an explicit reachable address.
  const generateDisabled = loading || !canGenerate || (!usingRelay && !selectedAddress)
  // Present Relay’s direct path as additive; the phone races both and favors direct on ties.
  const relayAddressLabel = t(
    'auto.components.settings.MobilePairingSetupSection.step2RelayDisclosure',
    'Also use a faster local path'
  )

  const addressControls = (
    <div id={MOBILE_SETTING_ANCHORS.networkInterface} className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <NetworkInterfacePicker
          networkInterfaces={networkInterfaces}
          customAddresses={customAddresses}
          selectedAddress={selectedAddress}
          selectedAddressIsCustom={selectedAddressIsCustom}
          onSelectedAddressChange={onSelectedAddressChange}
          onCustomAddressSelect={onCustomAddressSelect}
          onCustomAddressRemove={onCustomAddressRemove}
          className="min-w-[220px] justify-between font-normal"
        />
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onRefreshNetworkInterfaces}
              disabled={refreshingNetworkInterfaces}
              aria-label={t(
                'auto.components.settings.MobilePairingSetupSection.refresh',
                'Refresh network interfaces'
              )}
              className="text-muted-foreground"
            >
              <RefreshCw className={refreshingNetworkInterfaces ? 'animate-spin' : ''} />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={6}>
            {t(
              'auto.components.settings.MobilePairingSetupSection.refresh',
              'Refresh network interfaces'
            )}
          </TooltipContent>
        </Tooltip>
      </div>
      <p className="text-xs text-muted-foreground">
        {usingRelay
          ? t(
              'auto.components.settings.MobilePairingSetupSection.step2RelayDescription',
              'Optional. Pick the Wi‑Fi or Tailscale address your phone should use when nearby — usually faster than Knotport Gateway. The gateway still works when you’re away.'
            )
          : gatewayManaged
            ? t(
                'components.mobile.gateways.addressHint',
                'Your phone tries this address first, then this computer’s other addresses. You rarely need to change it.'
              )
            : t(
                'auto.components.settings.MobilePairingSetupSection.step2LocalDescription',
                'The phone must be able to reach this address on Tailscale or Wi‑Fi.'
              )}
      </p>
    </div>
  )

  return (
    <section className="space-y-5">
      <div className="space-y-1">
        <h3 className="text-sm font-medium">
          {t('auto.components.settings.MobilePairingSetupSection.title', 'Pair a phone')}
        </h3>
        <p className="text-xs text-muted-foreground">
          {t(
            'auto.components.settings.MobilePairingSetupSection.overview',
            'Generate a QR code, then scan it in Knotport Mobile under Pair Desktop.'
          )}
        </p>
      </div>

      <div className="space-y-2">
        {gatewayManaged ? null : (
          <p className="text-xs font-medium text-foreground">
            {t('auto.components.settings.MobilePairingSetupSection.step1Title', 'Connection')}
          </p>
        )}
        {connectionPathControl}
      </div>

      {/* One block for every connection path, so changing the path opens or closes the address in place. */}
      <div>
        <div ref={addressRevealRef}>
          {addressInDisclosure ? (
            <Button
              type="button"
              variant="ghost-muted"
              size="toolbar"
              aria-expanded={addressDisclosureOpen}
              aria-controls={addressControlsId}
              onClick={() => setAddressDisclosureOpen((open) => !open)}
              // As tall as the plain heading it stands in for.
              className="-my-1.5 -ml-2 flex"
            >
              {relayAddressLabel}
              <ChevronDown
                className={cn(
                  'size-3.5 transition-transform',
                  addressDisclosureOpen && 'rotate-180'
                )}
              />
            </Button>
          ) : (
            <p className="text-xs font-medium text-foreground">
              {usingRelay
                ? relayAddressLabel
                : t(
                    'auto.components.settings.MobilePairingSetupSection.step2Title',
                    'This computer’s address'
                  )}
            </p>
          )}
          {/* Mounted while closed so a settings jump can find and reveal the address picker. */}
          <Collapse
            id={addressControlsId}
            open={!addressInDisclosure || addressDisclosureOpen}
            keepMounted
          >
            <div className="pt-2">{addressControls}</div>
          </Collapse>
        </div>

        <NoticeSlot open={showGenerateAction}>
          <div className="pt-5">
            <Button
              onClick={onGenerateQr}
              disabled={generateDisabled}
              size="sm"
              className="gap-1.5"
            >
              {loading ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : hasQrCode ? (
                <RefreshCw className="size-3.5" />
              ) : (
                <QrCode className="size-3.5" />
              )}
              <SwapLabel
                align="center"
                active={hasQrCode ? 'regenerate' : 'generate'}
                options={{
                  generate: t(
                    'auto.components.settings.MobilePairingSetupSection.generate',
                    'Generate QR code'
                  ),
                  regenerate: t(
                    'auto.components.settings.MobilePairingSetupSection.regenerate',
                    'Regenerate QR code'
                  )
                }}
              />
            </Button>
          </div>
        </NoticeSlot>
      </div>
    </section>
  )
}
