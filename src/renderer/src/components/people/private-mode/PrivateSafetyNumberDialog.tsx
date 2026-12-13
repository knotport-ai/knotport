import { Check, Copy, Loader2, ShieldAlert, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import {
  extractBoundDeviceLabel,
  splitSafetyNumberGroups,
  type PrivateSafetyFingerprint,
  type PrivateTransportMode
} from './private-mode-types'
import { getPrivateTransportLabel } from './PrivateModeHeaderControl'

export type PrivateSafetyNumberDialogProps = {
  open: boolean
  peerName: string
  peerEndpointId: string
  activeTransport?: PrivateTransportMode
  fingerprint: PrivateSafetyFingerprint | null
  loading?: boolean
  verifying?: boolean
  error?: string | null
  onOpenChange: (open: boolean) => void
  onVerify: (options: { acceptKeyChange: boolean }) => void
}

export function PrivateSafetyNumberDialog({
  open,
  peerName,
  peerEndpointId,
  activeTransport,
  fingerprint,
  loading = false,
  verifying = false,
  error = null,
  onOpenChange,
  onVerify
}: PrivateSafetyNumberDialogProps): React.JSX.Element {
  const t = useTranslate()
  const [copied, setCopied] = useState(false)

  const boundDevice = extractBoundDeviceLabel(fingerprint?.peerEndpointId ?? peerEndpointId)
  const keyChanged = fingerprint?.trustState === 'KEY_CHANGED'
  const verified = fingerprint?.trustState === 'VERIFIED'
  const groups = fingerprint ? splitSafetyNumberGroups(fingerprint.safetyNumber) : []

  const handleCopy = (): void => {
    if (!fingerprint) {
      return
    }
    void navigator.clipboard?.writeText(fingerprint.safetyNumber).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    })
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent surface="security" className="max-w-md" data-private-safety-dialog="">
        <DialogHeader>
          <DialogTitle>
            <span className="inline-flex items-center gap-2">
              {keyChanged ? (
                <ShieldAlert className="size-4 text-destructive" aria-hidden />
              ) : (
                <ShieldCheck
                  className={cn('size-4', verified ? 'text-status-success' : 'text-foreground')}
                  aria-hidden
                />
              )}
              <span>
                {keyChanged
                  ? t(
                      'people.privateMode.safetyDialog.keyChangedTitle',
                      'Verify changed safety key'
                    )
                  : t('people.privateMode.safetyDialog.title', 'Safety number')}
              </span>
            </span>
          </DialogTitle>
          <DialogDescription>
            {t(
              'people.privateMode.safetyDialog.description',
              'Compare these digits with {{name}} on device {{device}} over another channel to confirm end-to-end encryption.',
              { name: peerName, device: boundDevice }
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs">
            <div className="min-w-0 space-y-0.5">
              <div className="font-medium text-foreground">
                {t('people.privateMode.safetyDialog.boundDevice', 'Bound device: {{device}}', {
                  device: boundDevice
                })}
                {activeTransport ? ` · ${getPrivateTransportLabel(activeTransport, t)}` : ''}
              </div>
              <div className="text-2xs text-muted-foreground">
                {t(
                  'people.privateMode.encryptionSummary',
                  'Zero server storage · Device-bound end-to-end encryption'
                )}
              </div>
              <div className="truncate font-mono text-2xs text-muted-foreground">
                {fingerprint?.peerEndpointId ?? peerEndpointId}
              </div>
            </div>
            <span
              data-private-trust-badge={fingerprint?.trustState ?? 'UNPINNED'}
              className={cn(
                'rounded-full border px-2 py-0.5 text-2xs font-medium',
                verified
                  ? 'border-status-success-border bg-status-success-background text-status-success'
                  : keyChanged
                    ? 'border-destructive/40 bg-destructive/10 text-destructive'
                    : 'border-border bg-background text-muted-foreground'
              )}
            >
              {verified
                ? t('people.privateMode.trust.verified', 'Verified')
                : keyChanged
                  ? t('people.privateMode.trust.keyChanged', 'Key changed')
                  : t('people.privateMode.trust.unverified', 'Unverified')}
            </span>
          </div>

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden />
              <span>{t('people.privateMode.safetyDialog.loading', 'Loading safety number…')}</span>
            </div>
          ) : error ? (
            <div
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          ) : fingerprint ? (
            <div className="space-y-2">
              <div
                data-private-safety-grid=""
                className="grid grid-cols-4 gap-2 rounded-xl border border-border bg-card p-3.5 text-center font-mono text-sm font-medium tracking-wide text-foreground"
              >
                {groups.map((group, idx) => (
                  <span key={`${idx}-${group}`} className="tabular-nums">
                    {group}
                  </span>
                ))}
              </div>
              <div className="flex items-center justify-between gap-2 text-2xs text-muted-foreground">
                <span className="truncate font-mono" title={fingerprint.hexFingerprint}>
                  {fingerprint.hexFingerprint}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={handleCopy}
                  className="shrink-0"
                >
                  {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
                  <span>
                    {copied
                      ? t('people.privateMode.safetyDialog.copied', 'Copied')
                      : t('people.privateMode.safetyDialog.copy', 'Copy')}
                  </span>
                </Button>
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-border bg-muted/30 px-3 py-4 text-center text-xs text-muted-foreground">
              {t(
                'people.privateMode.safetyDialog.noKeyYet',
                'Send or receive a private message first to pin this device key.'
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            {t('people.privateMode.safetyDialog.close', 'Close')}
          </Button>
          {fingerprint && (!verified || keyChanged) ? (
            <Button
              type="button"
              variant={keyChanged ? 'destructive' : 'default'}
              disabled={verifying}
              data-private-mark-verified=""
              onClick={() => onVerify({ acceptKeyChange: keyChanged })}
            >
              {verifying ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
              <span>
                {keyChanged
                  ? t(
                      'people.privateMode.safetyDialog.acceptAndVerify',
                      'Accept new key and verify'
                    )
                  : t('people.privateMode.safetyDialog.markVerified', 'Mark as verified')}
              </span>
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
