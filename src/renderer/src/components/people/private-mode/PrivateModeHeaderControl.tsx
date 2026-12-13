import { Clock, Lock, LockOpen, ShieldAlert, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { PrivateTransportMode, PrivateTrustState } from './private-mode-types'

export type PrivateModeHeaderControlProps = {
  enabled: boolean
  peerPrivateActive?: boolean
  activeTransport: PrivateTransportMode
  trustState: PrivateTrustState
  boundDeviceLabel?: string
  onToggle: (nextEnabled: boolean) => void
  onOpenSafetyVerification: () => void
}

export function getPrivateTransportLabel(
  transport: PrivateTransportMode,
  t: ReturnType<typeof useTranslate>
): string {
  switch (transport) {
    case 'direct_lan':
      return t('people.privateMode.transport.directLan', 'Direct LAN')
    case 'direct_wan':
      return t('people.privateMode.transport.directP2p', 'Direct P2P')
    case 'stateless_relay':
      return t('people.privateMode.transport.statelessRelay', 'Stateless relay')
    case 'offline_queued':
      return t('people.privateMode.transport.offlineQueued', 'Peer offline · queued locally')
  }
}

export function PrivateModeHeaderControl({
  enabled,
  peerPrivateActive = false,
  activeTransport,
  trustState,
  boundDeviceLabel,
  onToggle,
  onOpenSafetyVerification
}: PrivateModeHeaderControlProps): React.JSX.Element {
  const t = useTranslate()

  const transportLabel = getPrivateTransportLabel(activeTransport, t)
  const keyChanged = trustState === 'KEY_CHANGED'
  const verified = trustState === 'VERIFIED'
  const connected = enabled && (activeTransport !== 'offline_queued' || peerPrivateActive)
  const offlineQueued = enabled && !connected

  const toggleButton = (
    <Button
      type="button"
      variant={enabled || peerPrivateActive ? 'secondary-pill' : 'outline'}
      size="pill"
      role="switch"
      aria-checked={enabled}
      data-private-mode-toggle=""
      data-private-transport-badge={enabled ? activeTransport : undefined}
      data-peer-private-active={peerPrivateActive ? 'true' : undefined}
      onClick={() => onToggle(!enabled)}
    >
      {enabled ? (
        offlineQueued ? (
          <Clock className="size-3 shrink-0 text-status-warning-text" aria-hidden />
        ) : (
          <Lock className="size-3 shrink-0 text-status-success" aria-hidden />
        )
      ) : peerPrivateActive ? (
        <span
          data-private-mode-pulse-dot=""
          className="size-1.5 shrink-0 animate-pulse rounded-full bg-status-success"
          aria-hidden
        />
      ) : (
        <LockOpen className="size-3 shrink-0 text-muted-foreground" aria-hidden />
      )}
      <span>
        {connected
          ? t('people.privateMode.connectedLabel', 'Private mode · Connected')
          : offlineQueued
            ? t('people.privateMode.offlineLabel', 'Private mode · Offline')
            : !enabled && peerPrivateActive
              ? t('people.privateMode.peerActiveBadge', 'Private active')
              : t('people.privateMode.toggleLabel', 'Private mode')}
      </span>
    </Button>
  )

  return (
    <div className="flex items-center gap-1" data-private-mode-header-control="">
      {enabled ? (
        <Tooltip>
          <TooltipTrigger asChild>{toggleButton}</TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4} className="max-w-xs">
            <div className="space-y-0.5 text-2xs">
              <div className="font-medium">
                {transportLabel}
                {boundDeviceLabel
                  ? ` · ${t('people.privateMode.deviceBadge', 'Device: {{device}}', {
                      device: boundDeviceLabel
                    })}`
                  : ''}
              </div>
              <div className="opacity-80">
                {t(
                  'people.privateMode.encryptionSummary',
                  'Zero server storage · Device-bound end-to-end encryption'
                )}
              </div>
            </div>
          </TooltipContent>
        </Tooltip>
      ) : (
        toggleButton
      )}

      {enabled ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant={keyChanged ? 'destructive' : 'ghost'}
              size={keyChanged ? 'xs' : 'icon-xs'}
              data-private-verify-trigger=""
              aria-label={
                keyChanged
                  ? t('people.privateMode.keyChangedShort', 'Key changed')
                  : t('people.privateMode.verifySafetyKey', 'Verify safety key')
              }
              onClick={onOpenSafetyVerification}
            >
              {keyChanged ? (
                <>
                  <ShieldAlert className="size-3.5 shrink-0" />
                  <span>{t('people.privateMode.keyChangedShort', 'Key changed')}</span>
                </>
              ) : (
                <ShieldCheck
                  className={cn(
                    'size-3.5 shrink-0',
                    verified ? 'text-status-success' : 'text-muted-foreground'
                  )}
                />
              )}
            </Button>
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={4}>
            {keyChanged
              ? t('people.privateMode.keyChangedTooltip', 'Safety key changed — review and verify')
              : verified
                ? t('people.privateMode.verifiedTooltip', 'Safety key verified')
                : t(
                    'people.privateMode.verifySafetyKeyTooltip',
                    'Compare safety number for this device'
                  )}
          </TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  )
}
