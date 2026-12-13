import { ShieldAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SecuritySurface } from '@/components/ui/security-surface'
import { useTranslate } from '@/i18n/use-translate'

export type PrivateKeyChangedBannerProps = {
  peerName: string
  boundDeviceLabel: string
  onReviewAndVerify: () => void
}

export function PrivateKeyChangedBanner({
  peerName,
  boundDeviceLabel,
  onReviewAndVerify
}: PrivateKeyChangedBannerProps): React.JSX.Element {
  const t = useTranslate()
  return (
    <SecuritySurface>
      <div
        role="alert"
        data-private-key-changed-banner=""
        className="border-b border-destructive/35 bg-destructive/10 px-4 py-3 text-xs text-foreground"
      >
        <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-start gap-2.5">
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
            <div className="min-w-0">
              <div className="font-semibold text-foreground">
                {t('people.privateMode.keyChangedTitle', 'Safety key changed for {{name}}', {
                  name: peerName
                })}
              </div>
              <p className="mt-0.5 text-muted-foreground">
                {t(
                  'people.privateMode.keyChangedDescription',
                  'Sending in Private mode is paused for device {{device}} until you verify the new safety number.',
                  { device: boundDeviceLabel }
                )}
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="destructive"
            size="xs"
            data-private-key-changed-action=""
            onClick={onReviewAndVerify}
          >
            {t('people.privateMode.reviewNewKey', 'Review and verify new key')}
          </Button>
        </div>
      </div>
    </SecuritySurface>
  )
}
