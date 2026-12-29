import { useCallback, useEffect, useRef, useState } from 'react'
import { CircleAlert, ShieldCheck } from 'lucide-react'
import { toast } from 'sonner'
import type { WindowsMobileFirewallStatus } from '../../../../shared/remote-runtime/pairing/windows-mobile-firewall'
import { useMountedRef } from '../../hooks/useMountedRef'
import { useTranslate } from '../../i18n/use-translate'
import { Button } from '../ui/button'
import { NoticeSlot } from '../ui/notice-slot'
import { cn } from '../../lib/class-names'

type WindowsFirewallNoticeProps = {
  pairingReady: boolean
  address?: string
  /** Relay offers still carry a LAN endpoint, but a blocked one is not fatal. */
  usingRelay?: boolean
  /** Styles the card, its outer margin too: the space above folds away with it. */
  className?: string
}

type SupportedFirewallStatus = Extract<WindowsMobileFirewallStatus, { supported: true }>

/** The status to warn about, or null while Windows lets phones in or can't be asked. */
function blockingFirewallStatus(
  status: WindowsMobileFirewallStatus | null
): SupportedFirewallStatus | null {
  // Why: a Private-profile allow rule cannot help on managed domain networks.
  if (!status?.supported || status.networkCategory === 'domain') {
    return null
  }
  const allowed =
    !status.privateFirewallEnabled || (status.ruleAllowed && !status.blockingRuleDetected)
  return status.networkCategory !== 'public' && allowed ? null : status
}

export function WindowsFirewallNotice({
  pairingReady,
  address,
  usingRelay = false,
  className
}: WindowsFirewallNoticeProps): React.JSX.Element {
  const t = useTranslate()
  const [status, setStatus] = useState<WindowsMobileFirewallStatus | null>(null)
  const [repairing, setRepairing] = useState(false)
  const mountedRef = useMountedRef()
  const inspectIdRef = useRef(0)

  const inspect = useCallback(async (): Promise<WindowsMobileFirewallStatus | null> => {
    // UAC focus changes can race post-repair inspection; publish only the latest result.
    const inspectId = ++inspectIdRef.current
    if (!pairingReady) {
      setStatus(null)
      return null
    }
    try {
      const next = await window.api.mobile.getWindowsFirewallStatus(
        address ? { address } : undefined
      )
      if (mountedRef.current && inspectIdRef.current === inspectId) {
        setStatus(next)
      }
      return next
    } catch {
      if (mountedRef.current && inspectIdRef.current === inspectId) {
        setStatus(null)
      }
      return null
    }
  }, [address, mountedRef, pairingReady])

  useEffect(() => {
    void inspect()
    window.addEventListener('focus', inspect)
    return () => window.removeEventListener('focus', inspect)
  }, [inspect])

  const firewallStatus = pairingReady ? blockingFirewallStatus(status) : null

  async function repair(): Promise<void> {
    setRepairing(true)
    try {
      const result = await window.api.mobile.repairWindowsFirewall()
      if (!mountedRef.current) {
        return
      }
      if (result.ok) {
        // Successful elevation proves execution, not that managed policy removed overriding Block rules.
        const next = await inspect()
        if (!mountedRef.current) {
          return
        }
        if (
          next?.supported &&
          (!next.privateFirewallEnabled ||
            (next.ruleAllowed && !next.blockingRuleDetected && next.inspectionAvailable))
        ) {
          toast.success(
            t(
              'auto.components.mobile.WindowsFirewallNotice.repair-success',
              'Windows Firewall now allows Knotport Mobile on private networks'
            )
          )
          return
        }
        if (!next) {
          setStatus(firewallStatus)
        }
        toast.error(
          t(
            'auto.components.mobile.WindowsFirewallNotice.repair-unverified',
            'Windows Firewall access could not be verified'
          )
        )
        return
      }
      if (result.reason !== 'cancelled') {
        toast.error(
          t(
            'auto.components.mobile.WindowsFirewallNotice.repair-failed',
            'Could not update the Windows Firewall rules'
          )
        )
      }
    } catch {
      if (mountedRef.current) {
        toast.error(
          t(
            'auto.components.mobile.WindowsFirewallNotice.repair-failed',
            'Could not update the Windows Firewall rules'
          )
        )
      }
    } finally {
      if (mountedRef.current) {
        setRepairing(false)
      }
    }
  }

  return (
    <NoticeSlot open={firewallStatus !== null}>
      {firewallStatus ? (
        <WindowsFirewallCard
          status={firewallStatus}
          usingRelay={usingRelay}
          repairing={repairing}
          onRepair={() => void repair()}
          className={className}
        />
      ) : null}
    </NoticeSlot>
  )
}

function WindowsFirewallCard({
  status,
  usingRelay,
  repairing,
  onRepair,
  className
}: {
  status: SupportedFirewallStatus
  usingRelay: boolean
  repairing: boolean
  onRepair: () => void
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const networkIsPublic = status.networkCategory === 'public'
  const { blockingRuleDetected } = status
  return (
    <div className={cn('rounded-lg border border-border bg-muted/40 p-3', className)}>
      <div className="flex items-start gap-2.5">
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1 space-y-2">
          <div className="space-y-1">
            <p className="text-sm font-medium">
              {networkIsPublic
                ? t(
                    'auto.components.mobile.WindowsFirewallNotice.public-title',
                    'Windows marks this network as public'
                  )
                : blockingRuleDetected
                  ? t(
                      'auto.components.mobile.WindowsFirewallNotice.blocked-title',
                      'Windows may be blocking Knotport Mobile'
                    )
                  : t(
                      'auto.components.mobile.WindowsFirewallNotice.missing-title',
                      'Allow phone connections through Windows Firewall'
                    )}
            </p>
            <p className="text-xs text-muted-foreground">
              {networkIsPublic
                ? t(
                    'auto.components.mobile.WindowsFirewallNotice.public-description',
                    'Change this trusted Wi-Fi network to Private before allowing Knotport Mobile connections.'
                  )
                : blockingRuleDetected
                  ? t(
                      'auto.components.mobile.WindowsFirewallNotice.blocked-description',
                      'An existing inbound Block rule can override the pairing exception. Repair removes conflicting TCP rules for this Knotport app, then allows port {{port}} on Private networks.',
                      { port: status.port }
                    )
                  : t(
                      'auto.components.mobile.WindowsFirewallNotice.missing-description',
                      'Windows may block the pairing server. Add a rule for this Knotport app and TCP port {{port}} on Private networks.',
                      { port: status.port }
                    )}
            </p>
            {usingRelay ? (
              <p className="text-xs text-muted-foreground">
                {t(
                  'auto.components.mobile.WindowsFirewallNotice.relay-note',
                  'Pairing still works over Knotport Gateway — allowing this only adds the faster local connection.'
                )}
              </p>
            ) : null}
          </div>
          {networkIsPublic ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void window.api.mobile.openWindowsNetworkSettings()}
            >
              {t(
                'auto.components.mobile.WindowsFirewallNotice.open-settings',
                'Open network settings'
              )}
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              onClick={onRepair}
              busy={repairing}
              busyLabel={t(
                'auto.components.mobile.WindowsFirewallNotice.waiting',
                'Waiting for Windows…'
              )}
            >
              <ShieldCheck aria-hidden="true" />
              {blockingRuleDetected
                ? t('auto.components.mobile.WindowsFirewallNotice.repair', 'Repair firewall access')
                : t(
                    'auto.components.mobile.WindowsFirewallNotice.allow',
                    'Allow phone connections'
                  )}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
