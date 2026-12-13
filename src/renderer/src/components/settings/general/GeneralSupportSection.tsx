import type React from 'react'
import { useState } from 'react'
import { ExternalLink, Loader2 } from 'lucide-react'
import { useMountedRef } from '@/hooks/useMountedRef'
import { Button } from '../../ui/button'
import { useTranslate } from '@/i18n/use-translate'

// Do not deep-link to /stargazers: GitHub 404s that page for users without repo write access.
const KNOTPORT_GITHUB_URL = 'https://github.com/knotport-ai/knotport'

/** The About group's quiet GitHub link, on the header's right edge. */
export function GeneralSupportStarAction(): React.JSX.Element {
  const t = useTranslate()
  const mountedRef = useMountedRef()
  const [opening, setOpening] = useState(false)

  const handleOpenGitHub = async (): Promise<void> => {
    setOpening(true)
    try {
      await window.api.shell.openUrl(KNOTPORT_GITHUB_URL)
    } finally {
      if (mountedRef.current) {
        setOpening(false)
      }
    }
  }

  return (
    <Button
      type="button"
      variant="ghost-muted"
      size="xs"
      onClick={() => void handleOpenGitHub()}
      disabled={opening}
      aria-label={t(
        'auto.components.settings.GeneralSupportSection.6922c1fa2b',
        'Star Knotport on GitHub'
      )}
    >
      {opening ? <Loader2 className="animate-spin" /> : <ExternalLink />}
      {t('auto.components.settings.GeneralSupportSection.964acc6bb4', 'Star')}
    </Button>
  )
}
