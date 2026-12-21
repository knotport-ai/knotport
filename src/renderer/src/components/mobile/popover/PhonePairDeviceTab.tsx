import { useEffect, useRef } from 'react'
import { Trans } from 'react-i18next'
import { CircleAlert, Copy, Link2, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { i18n, translate } from '@/i18n/i18n'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { MachineNameField } from '../../machine-identity/MachineNameField'
import { useLanPairingCode } from '../lan-pairing-code-store'
import { NetworkInterfacePicker } from '../NetworkInterfacePicker'
import { MobilePairingConnectionOptions } from '../pairing/MobilePairingConnectionOptions'
import { MobileRelayBetaNotice } from '../pairing/MobileRelayBetaNotice'
import { MobileRelayMintFailureNotice } from '../mobile-relay-mint-failure-notice'
import { GatewayServiceNotice } from '../GatewayServiceNotice'
import { PhoneRouteRow } from './PhoneRouteRow'
import { useGatewayManagesPairing } from '../use-gateway-manages-pairing'
import { WindowsFirewallNotice } from '../WindowsFirewallNotice'
import type { PhonePairingSession } from './use-phone-pairing-session'

function emptyPairingQrMessage(session: PhonePairingSession, t: Translate): string {
  if (session.relayMintFailure != null) {
    return t('auto.components.mobile.MobileHero.noRelayCode', 'No pairing code available')
  }
  if (!session.canGeneratePairing && session.connectionMode === 'automatic') {
    return t(
      'auto.components.mobile.MobileHero.qrSignInRequired',
      'Sign in to create a Relay pairing code'
    )
  }
  if (session.pairingQrError && session.pairingUrl != null) {
    return t(
      'auto.components.mobile.MobileHero.qrRenderFailed',
      'QR couldn’t be rendered — copy the code below'
    )
  }
  if (!session.canGeneratePairing) {
    return t('auto.components.mobile.MobileHero.noPairingCode', 'No pairing code available')
  }
  return t(
    'auto.components.mobile.MobileHero.qrGeneratePrompt',
    'Generate a pairing code to continue'
  )
}

async function copyLanCode(code: string): Promise<void> {
  try {
    await window.api.ui.writeClipboardText(code)
    toast.success(translate('components.mobile.popover.codeCopied', 'Code copied'))
  } catch {
    toast.error(
      translate('auto.components.mobile.MobilePage.6a66e38943', 'Failed to copy pairing code')
    )
  }
}

/** The popover's Pair device tab: the live offer beside how to scan it, then where it points and who it names. */
export function PhonePairDeviceTab({
  session,
  footer
}: {
  session: PhonePairingSession
  footer: React.ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const lanCode = useLanPairingCode(session.pairingUrl)
  const gatewayManaged = useGatewayManagesPairing()
  const { pairQrDataUrl, pairLoading, relayMintFailure } = session
  const usingRelay = session.connectionMode === 'automatic'
  const emptyQrMessage =
    !pairLoading && pairQrDataUrl == null ? emptyPairingQrMessage(session, t) : null
  const copyLinkRef = useRef<HTMLButtonElement | null>(null)
  const pairingWasReadyRef = useRef(session.pairingUrl != null && !pairLoading)

  useEffect(() => {
    const pairingReady = session.pairingUrl != null && !pairLoading
    const becameReady = !pairingWasReadyRef.current && pairingReady
    pairingWasReadyRef.current = pairingReady
    if (becameReady && document.activeElement === document.body) {
      copyLinkRef.current?.focus()
    }
  }, [pairLoading, session.pairingUrl])

  return (
    <div className="flex flex-col">
      <PhoneRouteRow
        onRouteChanged={session.regeneratePairing}
        connectionMode={session.connectionMode}
        serviceFailed={session.serviceFailure != null}
      />
      {gatewayManaged ? null : (
        <div className="mt-3">
          <MobilePairingConnectionOptions
            value={session.connectionMode}
            onChange={session.changeConnectionMode}
            compact
            relayMintFailed={relayMintFailure != null}
            relayMintRetrying={relayMintFailure != null && pairLoading}
          />
          <MobileRelayBetaNotice className="mt-1.5 px-0.5 text-xs" />
        </div>
      )}
      {relayMintFailure != null ? (
        <MobileRelayMintFailureNotice
          className="mt-3"
          failure={relayMintFailure}
          onUseLan={session.useLan}
          onRetry={session.regeneratePairing}
          onCopyDiagnostics={session.copyRelayDiagnostics}
          compact
          busy={pairLoading}
        />
      ) : null}
      {session.serviceFailure != null ? (
        <GatewayServiceNotice
          className="mt-3"
          failure={session.serviceFailure}
          busy={pairLoading}
          onRetry={session.regeneratePairing}
        />
      ) : null}
      <div className="mt-3 grid grid-cols-[148px_minmax(0,1fr)] items-start gap-3.5">
        {/* QR codes need a light quiet zone in both themes, so the pad stays white. */}
        <div
          className="relative grid size-[148px] place-items-center overflow-hidden rounded-[10px] bg-white p-[9px]"
          aria-busy={pairLoading}
        >
          {pairQrDataUrl ? (
            <img
              src={pairQrDataUrl}
              alt={t('auto.components.mobile.MobileHero.27735e5f4e', 'Pairing QR')}
              className={cn(
                'block size-full [image-rendering:pixelated]',
                pairLoading && 'opacity-30'
              )}
            />
          ) : null}
          {pairLoading ? (
            <span className="absolute inset-0 grid place-items-center text-xs text-black/55">
              {t('auto.components.mobile.MobileHero.65b3f2e8bc', 'Generating…')}
            </span>
          ) : null}
          {emptyQrMessage != null ? (
            <span className="px-2 text-center text-xs text-black/55">{emptyQrMessage}</span>
          ) : null}
        </div>
        <span className="sr-only" role="status" aria-live="polite">
          {pairQrDataUrl != null && !pairLoading
            ? t('auto.components.mobile.MobileHero.pairingCodeReady', 'Pairing code ready')
            : ''}
        </span>
        <div className="min-w-0">
          <p className="text-[13px] leading-[18px] font-medium">
            {t('auto.components.settings.MobilePane.dd3cd78d04', 'Scan with Knotport Mobile')}
          </p>
          <p className="mt-0.5 text-xs leading-4 text-muted-foreground">
            <Trans
              i18n={i18n}
              defaults={t(
                'auto.components.mobile.MobileHero.openAppAndScan',
                'Open Knotport Mobile, tap <strong>Pair Desktop</strong>, and scan the code.'
              )}
              components={{ strong: <strong className="font-medium text-popover-foreground" /> }}
            />
          </p>
          {lanCode && !pairLoading ? (
            <>
              <p className="mt-3 text-xs leading-4 text-muted-foreground">
                {t(
                  'components.mobile.popover.lanCodeIntro',
                  'On the same network? Choose “Enter a code” and type:'
                )}
              </p>
              <div className="mt-[5px] inline-flex h-7 items-center gap-2 rounded-[7px] bg-modal-tonal-surface-hover pr-1 pl-[9px]">
                <span
                  className="font-mono text-[13px] font-semibold tracking-[0.12em] select-text"
                  data-mobile-lan-pairing-code
                >
                  {lanCode}
                </span>
                <Button
                  type="button"
                  variant="ghost-muted"
                  size="icon-xs"
                  aria-label={t('components.mobile.popover.copyCode', 'Copy code')}
                  title={t('components.mobile.popover.copyCode', 'Copy code')}
                  onClick={() => void copyLanCode(lanCode)}
                >
                  <Copy />
                </Button>
              </div>
            </>
          ) : null}
          <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1">
            <Button
              ref={copyLinkRef}
              type="button"
              variant="link-muted"
              size="inlineText"
              onClick={session.copyPairingLink}
              disabled={!session.pairingUrl || pairLoading}
            >
              <Link2 />
              {t('components.mobile.popover.copyLink', 'Copy link')}
            </Button>
            {relayMintFailure == null ? (
              <Button
                type="button"
                variant="link-muted"
                size="inlineText"
                onClick={session.regeneratePairing}
                disabled={pairLoading || !session.canGeneratePairing}
              >
                <RefreshCw />
                {pairLoading
                  ? t('auto.components.mobile.MobileHero.65b3f2e8bc', 'Generating…')
                  : pairQrDataUrl
                    ? t('components.mobile.popover.regenerate', 'Regenerate')
                    : t('auto.components.mobile.MobileHero.a6cffbbb0b', 'Generate code')}
              </Button>
            ) : null}
          </div>
        </div>
      </div>
      {session.pairingQrError ? (
        <p className="mt-2 flex items-start gap-1.5 text-xs text-destructive" role="alert">
          <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span className="min-w-0">
            {t(
              'auto.components.mobile.MobileHero.pairingQrError',
              'This pairing code couldn’t be rendered as a QR code. Copy it into Knotport Mobile instead.'
            )}
          </span>
        </p>
      ) : null}
      <div className="mt-3 rounded-[9px] bg-modal-tonal-surface">
        <div className="flex min-h-[34px] items-center gap-2 px-2.5">
          <span className="w-[92px] shrink-0 text-xs text-muted-foreground">
            {t('auto.components.mobile.MobileHero.dfd2aa9d5d', 'Network')}
          </span>
          <NetworkInterfacePicker
            networkInterfaces={session.networkInterfaces}
            customAddresses={session.customAddresses}
            selectedAddress={session.selectedAddress}
            selectedAddressIsCustom={session.selectedAddressIsCustom}
            onSelectedAddressChange={session.selectAddress}
            onCustomAddressSelect={session.selectCustomAddress}
            onCustomAddressRemove={session.removeCustomAddress}
            beforeCustomAddressChange={session.beforeCustomAddressChange}
            triggerVariant="row"
            className="min-w-0 flex-1"
          />
          <Button
            type="button"
            variant="ghost-muted"
            size="icon-xs"
            onClick={session.refreshNetworkInterfaces}
            disabled={session.refreshingNetworkInterfaces}
            aria-label={t(
              'auto.components.mobile.MobileHero.85067b9e06',
              'Refresh network interfaces'
            )}
            title={t('auto.components.mobile.MobileHero.85067b9e06', 'Refresh network interfaces')}
          >
            <RefreshCw
              className={cn(
                'size-3.5',
                session.refreshingNetworkInterfaces && 'animate-spin motion-reduce:animate-none'
              )}
            />
          </Button>
        </div>
        <MachineNameField
          id="phone-pairing-machine-name"
          variant="row"
          className="min-h-[34px] px-2.5 shadow-[inset_0_1px_0_var(--modal-tonal-hairline)]"
        />
      </div>
      {usingRelay && !gatewayManaged ? (
        <p className="mt-2 px-0.5 text-xs leading-4 text-muted-foreground">
          {t(
            'auto.components.mobile.MobileHero.directAddressHint',
            'Optional. Pick the Wi‑Fi or Tailscale address your phone should use when nearby — usually faster than Relay. Relay still works when you’re away.'
          )}
        </p>
      ) : null}
      <WindowsFirewallNotice
        pairingReady={pairQrDataUrl != null}
        address={session.selectedAddress}
        usingRelay={usingRelay}
        className="mt-3 border-0 bg-modal-tonal-surface"
      />
      {footer}
    </div>
  )
}
