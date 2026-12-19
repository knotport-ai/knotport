import { useState } from 'react'
import { ArrowLeft, Copy, ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useTranslate } from '@/i18n/use-translate'
import { AndroidLogo, IosBrandIcon } from '../MobileBrandIcons'
import { getInstallCopy, type Platform } from '../mobile-platform-copy'
import { useMobileInstallActions } from '../use-mobile-install-actions'
import { useMobileInstallQr } from '../use-mobile-install-qr'

function isPlatform(value: string): value is Platform {
  return value === 'ios' || value === 'android'
}

/** "Get the app": the store QR for a phone without Knotport Mobile yet, then back to the pairing code. */
export function PhoneInstallAppView({ onBack }: { onBack: () => void }): React.JSX.Element {
  const t = useTranslate()
  const [platform, setPlatform] = useState<Platform>('ios')
  const installQrUrl = useMobileInstallQr(true, platform)
  const { copyInstallUrl, openAndroidInstallGuide, openInstallUrl } =
    useMobileInstallActions(platform)
  const installCopy = getInstallCopy(platform, t)
  return (
    <div className="flex flex-col" data-phone-install-view="">
      <div className="mt-3 flex items-center">
        <Button type="button" variant="link-muted" size="inlineText" onClick={onBack}>
          <ArrowLeft aria-hidden />
          {t('auto.components.mobile.MobileHero.b622eba64d', 'Back')}
        </Button>
      </div>
      <div className="mt-2.5 grid grid-cols-[148px_minmax(0,1fr)] items-start gap-3.5">
        <div className="grid size-[148px] place-items-center overflow-hidden rounded-[10px] bg-white p-[9px]">
          {installQrUrl ? (
            <img
              src={installQrUrl}
              alt={t('auto.components.mobile.MobileHero.3241f3c26a', 'Install QR')}
              className="block size-full [image-rendering:pixelated]"
            />
          ) : null}
        </div>
        <div className="min-w-0">
          <p className="text-[13px] leading-[18px] font-medium">
            {t('components.mobile.popover.installTitle', 'Get Knotport Mobile')}
          </p>
          <p className="mt-0.5 text-xs leading-4 text-muted-foreground">
            {t(
              'components.mobile.popover.installHint',
              'Scan with your phone’s camera to install it, then come back to pair.'
            )}
          </p>
          <Tabs
            value={platform}
            onValueChange={(value) => {
              if (isPlatform(value)) {
                setPlatform(value)
              }
            }}
            className="mt-2.5"
          >
            <TabsList variant="tonal" size="segmented" className="grid w-full grid-cols-2">
              <TabsTrigger value="ios">
                <IosBrandIcon className="size-3 fill-current" />
                {t('auto.components.mobile.MobileHero.711e6f4b47', 'iOS')}
              </TabsTrigger>
              <TabsTrigger value="android">
                <AndroidLogo className="size-3 fill-current" />
                {t('auto.components.mobile.MobileHero.ac1eb64952', 'Android')}
              </TabsTrigger>
            </TabsList>
          </Tabs>
          <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1">
            <Button type="button" variant="link-quiet" size="inlineText" onClick={openInstallUrl}>
              <ExternalLink aria-hidden />
              {installCopy.ctaLabel}
            </Button>
            <Button
              type="button"
              variant="link-muted"
              size="inlineText"
              onClick={() => void copyInstallUrl()}
            >
              <Copy aria-hidden />
              {t('auto.components.mobile.MobileHero.aa97420ba4', 'Copy install link')}
            </Button>
            {platform === 'android' ? (
              <Button
                type="button"
                variant="link-muted"
                size="inlineText"
                onClick={openAndroidInstallGuide}
              >
                <ExternalLink aria-hidden />
                {t('auto.components.mobile.MobileHero.androidHelp.guide', 'Install guide')}
              </Button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}
