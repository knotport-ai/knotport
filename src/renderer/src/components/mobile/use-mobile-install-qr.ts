import { useEffect, useState } from 'react'
import QRCodeBrowser from 'qrcode/lib/browser'
import { getInstallCopy, type Platform } from './mobile-platform-copy'

async function renderQrDataUrl(text: string): Promise<string> {
  return QRCodeBrowser.toDataURL(text, {
    errorCorrectionLevel: 'M',
    margin: 2,
    width: 232
  })
}

export function useMobileInstallQr(enabled: boolean, platform: Platform): string | null {
  const [installQrUrl, setInstallQrUrl] = useState<string | null>(null)

  // Generate only while the install view shows and hide stale platform images while their replacement renders.
  useEffect(() => {
    if (!enabled) {
      return
    }
    setInstallQrUrl(null)
    let cancelled = false
    void (async () => {
      try {
        const dataUrl = await renderQrDataUrl(getInstallCopy(platform).url)
        if (!cancelled) {
          setInstallQrUrl(dataUrl)
        }
      } catch {
        if (!cancelled) {
          setInstallQrUrl(null)
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [enabled, platform])

  return installQrUrl
}
