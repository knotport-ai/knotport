import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Check, CircleAlert, Copy, Maximize2, QrCode } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '../../../ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../../../ui/dialog'
import { NoticeSlot } from '../../../ui/notice-slot'
import { Skeleton } from '../../../ui/skeleton'
import { SwapLabel } from '../../../ui/swap-label'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

// Codes are drawn at two pixels a module, so their size follows the length of the pairing link. This
// holds the ones Knotport makes; a longer link widens the frame once, for as long as the page is open.
const QR_FRAME_PX = 240

type MobilePairingQrSectionProps = {
  qrDataUrl: string | null
  qrSize?: number | null
  qrError: boolean
  pairingUrl: string | null
  /** When the code stops working, or null for one that has no end. */
  expiresAt?: number | null
  endpoint: string | null
  refreshesAutomatically?: boolean
  /** A code is on its way. The one before it is gone by then. */
  loading: boolean
  /** The code on its way takes the place of one that was shown. */
  replacing: boolean
  codeCopied: boolean
  /** The code was found expired as someone reached for it. */
  onExpired?: () => void
  onCodeCopiedChange: (copied: boolean) => void
}

export function MobilePairingQrSection({
  qrDataUrl,
  qrSize = null,
  qrError,
  pairingUrl,
  expiresAt = null,
  endpoint,
  refreshesAutomatically = false,
  loading,
  replacing,
  codeCopied,
  onExpired,
  onCodeCopiedChange
}: MobilePairingQrSectionProps): React.JSX.Element {
  const t = useTranslate()
  const hasCode = Boolean(qrDataUrl || pairingUrl)
  // Closed until the first code is asked for. After that the space stays, code or no code.
  const [opened, setOpened] = useState(hasCode || loading)
  if (!opened && (hasCode || loading)) {
    setOpened(true)
  }
  const [frameSize, setFrameSize] = useState(QR_FRAME_PX)
  if (qrSize !== null && qrSize > frameSize) {
    setFrameSize(qrSize)
  }
  // The large view keeps its size while its code is replaced, and closes when no other is coming.
  const [lastQrSize, setLastQrSize] = useState(qrSize)
  if (qrSize !== null && qrSize !== lastQrSize) {
    setLastQrSize(qrSize)
  }
  const [enlarged, setEnlarged] = useState(false)
  if (enlarged && !qrDataUrl && !loading) {
    setEnlarged(false)
  }
  const renderedQrSize = qrSize ?? 192
  const enlargedQrSize = lastQrSize == null ? 288 : lastQrSize * 2
  const pairingCodeButtonMountedRef = useRef(false)
  const pairingCodeButtonRef = useRef<HTMLButtonElement | null>(null)
  const hadPairingUrlRef = useRef(pairingUrl != null)
  const newCodeTakesFocusRef = useRef(true)
  const codeCopiedResetTimerRef = useRef<number | null>(null)

  const clearCodeCopiedResetTimer = useCallback(() => {
    if (codeCopiedResetTimerRef.current !== null) {
      window.clearTimeout(codeCopiedResetTimerRef.current)
      codeCopiedResetTimerRef.current = null
    }
  }, [])

  const setPairingCodeButtonRef = useCallback(
    (node: HTMLButtonElement | null) => {
      pairingCodeButtonMountedRef.current = node !== null
      pairingCodeButtonRef.current = node
      if (node === null) {
        clearCodeCopiedResetTimer()
      }
    },
    [clearCodeCopiedResetTimer]
  )

  // Before the browser takes focus off the button that goes with the code. A code replaced while
  // someone is elsewhere on the page must not pull them, or the page, back to it.
  useLayoutEffect(() => {
    if (hadPairingUrlRef.current && pairingUrl === null) {
      newCodeTakesFocusRef.current =
        !replacing || document.activeElement === pairingCodeButtonRef.current
    }
  }, [pairingUrl, replacing])

  useEffect(() => {
    const becameReady = !hadPairingUrlRef.current && pairingUrl != null
    hadPairingUrlRef.current = pairingUrl != null
    if (becameReady && newCodeTakesFocusRef.current && document.activeElement === document.body) {
      pairingCodeButtonRef.current?.focus()
    }
  }, [pairingUrl])

  /** Asked of the clock at the last moment: a timer can be late, or asleep with the computer. */
  function codeExpired(): boolean {
    if (expiresAt === null || Date.now() < expiresAt) {
      return false
    }
    onExpired?.()
    return true
  }

  async function copyPairingCode() {
    if (!pairingUrl || codeExpired()) {
      return
    }
    try {
      await window.api.ui.writeClipboardText(pairingUrl)
      if (!pairingCodeButtonMountedRef.current) {
        return
      }
      clearCodeCopiedResetTimer()
      onCodeCopiedChange(true)
      codeCopiedResetTimerRef.current = window.setTimeout(() => {
        codeCopiedResetTimerRef.current = null
        onCodeCopiedChange(false)
      }, 2000)
    } catch {
      toast.error(
        t('auto.components.settings.MobilePane.711231348f', 'Failed to copy pairing code')
      )
    }
  }

  const scanHint = t(
    'auto.components.settings.MobilePane.310924ad2c',
    'Scan this code with the Knotport mobile app. Each code creates a unique device token.'
  )

  return (
    <>
      <NoticeSlot open={opened}>
        <div>
          <div className="flex flex-col items-center gap-3 border-y border-settings-divider py-6">
            <div
              data-pairing-qr-frame=""
              className={cn(
                'grid place-items-center overflow-hidden rounded-lg',
                qrDataUrl ? 'bg-white shadow-xs' : 'bg-foreground/5'
              )}
              style={{ width: frameSize, height: frameSize }}
            >
              {qrDataUrl ? (
                <button
                  type="button"
                  onClick={() => setEnlarged(!codeExpired())}
                  className="group relative grid size-full cursor-pointer place-items-center"
                >
                  <img
                    key={qrDataUrl}
                    src={qrDataUrl}
                    alt={t(
                      'auto.components.settings.MobilePane.6436e56546',
                      'QR Code for mobile pairing'
                    )}
                    width={renderedQrSize}
                    height={renderedQrSize}
                    className="block animate-in fade-in-0 duration-200 motion-reduce:animate-none"
                    style={{ imageRendering: 'pixelated' }}
                  />
                  <Maximize2 className="absolute top-1.5 right-1.5 size-3 text-black/30 can-hover:opacity-0 transition-opacity group-hover:opacity-100" />
                </button>
              ) : (
                <QrCode
                  aria-hidden
                  strokeWidth={1.5}
                  className={cn(
                    'size-10 text-muted-foreground/50',
                    loading && 'animate-pulse motion-reduce:animate-none'
                  )}
                />
              )}
            </div>
            <p className="min-h-[1lh] w-full text-center font-mono text-xs text-muted-foreground">
              {endpoint}
            </p>
            <div className="flex max-w-xs text-center text-xs text-muted-foreground">
              <SwapLabel
                active={qrError ? 'failed' : refreshesAutomatically ? 'refreshes' : 'plain'}
                align="center"
                options={{
                  plain: scanHint,
                  refreshes: `${scanHint} ${t(
                    'auto.components.settings.MobilePane.codeRefreshesAutomatically',
                    'Code refreshes automatically. A copied code works for up to 10 minutes.'
                  )}`,
                  failed: (
                    <span
                      className="flex items-start gap-1.5 text-start text-destructive"
                      role={qrError ? 'alert' : undefined}
                    >
                      <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                      <span>
                        {t(
                          'auto.components.settings.MobilePane.pairingQrError',
                          'This pairing code couldn’t be rendered as a QR code. Copy it into Knotport Mobile instead.'
                        )}
                      </span>
                    </span>
                  )
                }}
              />
            </div>
            <div className="flex w-full max-w-lg flex-col gap-1.5 px-4">
              <div className="text-muted-foreground text-center text-xs">
                {t(
                  'auto.components.settings.MobilePane.e778ecb209',
                  'Or paste this code in the mobile app:'
                )}
              </div>
              {/* Four lines whatever the link's length; Copy takes all of it. */}
              <Button
                ref={setPairingCodeButtonRef}
                variant="outline"
                size="sm"
                disabled={!pairingUrl}
                onClick={() => void copyPairingCode()}
                aria-label={t(
                  'auto.components.settings.MobilePane.copyPairingCode',
                  'Copy pairing code'
                )}
                className="font-mono text-[11px] leading-tight whitespace-normal break-all h-auto py-2 px-3"
              >
                <span className="grid h-[4lh] flex-1 content-center text-left">
                  {pairingUrl ? (
                    <span key="code" className="line-clamp-4">
                      {pairingUrl}
                    </span>
                  ) : (
                    <span key="placeholder" className="space-y-2">
                      <Skeleton className="h-[0.75em]" />
                      <Skeleton className="h-[0.75em]" />
                      <Skeleton className="h-[0.75em] w-2/3" />
                    </span>
                  )}
                </span>
                {codeCopied && pairingUrl ? (
                  <Check className="ml-2 size-3.5 shrink-0 text-emerald-500" />
                ) : (
                  <Copy className="ml-2 size-3.5 shrink-0" />
                )}
              </Button>
            </div>
          </div>
        </div>
      </NoticeSlot>

      <Dialog open={enlarged && (qrDataUrl !== null || loading)} onOpenChange={setEnlarged}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {t('auto.components.settings.MobilePane.dd3cd78d04', 'Scan with Knotport Mobile')}
            </DialogTitle>
          </DialogHeader>
          <div className="flex flex-col items-center gap-3">
            <div
              data-pairing-qr-enlarged=""
              className={cn(
                'box-content grid place-items-center rounded-lg p-4',
                qrDataUrl ? 'bg-white' : 'bg-foreground/5'
              )}
              style={{ width: enlargedQrSize, height: enlargedQrSize }}
            >
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt={t(
                    'auto.components.settings.MobilePane.6436e56546',
                    'QR Code for mobile pairing'
                  )}
                  width={enlargedQrSize}
                  height={enlargedQrSize}
                  className="block"
                  style={{ imageRendering: 'pixelated' }}
                />
              ) : (
                <QrCode
                  aria-hidden
                  strokeWidth={1.5}
                  className="size-10 animate-pulse text-muted-foreground/50 motion-reduce:animate-none"
                />
              )}
            </div>
            <p className="min-h-[1lh] font-mono text-xs text-muted-foreground">{endpoint}</p>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
