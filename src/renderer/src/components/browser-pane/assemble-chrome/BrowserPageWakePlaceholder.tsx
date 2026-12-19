import { useEffect, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { BrowserPage } from '../../../../../shared/browser/workspaces/browser-workspace-types'
import { getBrowserDisplayTitle } from '../../../../../shared/browser/browser-display-title'
import { redactKagiSessionToken } from '../../../../../shared/browser/navigation/browser-url'
import { BrowserFavicon } from '../describe-page/browser-favicon'
import { useIsBrowserPageFreed } from '../host-guest/retention/browser-freed-pages'

const FADE_OUT_MS = 150

function extractHostname(rawUrl: string): string | null {
  try {
    const parsed = new URL(redactKagiSessionToken(rawUrl))
    return parsed.host || null
  } catch {
    return null
  }
}

export function BrowserPageWakePlaceholder({
  browserTab,
  isActive,
  isBlankTab,
  showFailureOverlay
}: {
  browserTab: Pick<BrowserPage, 'id' | 'url' | 'title' | 'faviconUrl'>
  isActive: boolean
  isBlankTab: boolean
  showFailureOverlay: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const isFreed = useIsBrowserPageFreed(browserTab.id)
  const shouldShow = isActive && isFreed && !isBlankTab && !showFailureOverlay
  const [fading, setFading] = useState(false)
  const [wasShowing, setWasShowing] = useState(shouldShow)

  if (shouldShow !== wasShowing) {
    setWasShowing(shouldShow)
    setFading(!shouldShow && isActive && !isBlankTab && !showFailureOverlay)
  }

  useEffect(() => {
    if (!fading) {
      return
    }
    const timer = setTimeout(() => setFading(false), FADE_OUT_MS)
    return () => clearTimeout(timer)
  }, [fading])

  if (!shouldShow && !fading) {
    return null
  }

  const title = getBrowserDisplayTitle(browserTab.title, browserTab.url)
  const hostname = extractHostname(browserTab.url)

  return (
    <div
      data-browser-wake-placeholder={browserTab.id}
      data-browser-wake-state={shouldShow ? 'waking' : 'fading'}
      aria-live="polite"
      className={cn(
        'pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-background transition-opacity duration-150',
        shouldShow ? 'opacity-100' : 'opacity-0'
      )}
    >
      <div className="flex max-w-sm flex-col items-center gap-3 px-6 py-5 text-center">
        <div className="flex size-12 items-center justify-center rounded-xl bg-muted/60">
          <BrowserFavicon faviconUrl={browserTab.faviconUrl} className="size-6" />
        </div>
        <div className="min-w-0 max-w-full space-y-1">
          <div className="truncate text-sm font-medium text-foreground">{title}</div>
          {hostname ? (
            <div className="truncate text-xs text-muted-foreground">{hostname}</div>
          ) : null}
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <span
            className="size-1.5 rounded-full bg-muted-foreground/60 animate-pulse"
            aria-hidden
          />
          <span>{t('browser.wakePlaceholder.waking', 'Waking…')}</span>
        </div>
      </div>
    </div>
  )
}
