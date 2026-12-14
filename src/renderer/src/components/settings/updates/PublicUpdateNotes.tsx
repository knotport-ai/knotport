import type React from 'react'
import type { UpdateStatus } from '../../../../../shared/updater/update-status-types'
import { useTranslate } from '@/i18n/use-translate'
import { openAppHttpLinkFromAnchor } from '@/lib/browser/navigation/app-http-link-open'
import { releaseNotesUrl } from './update-version-label'

export function PublicUpdateNotes({
  status
}: {
  status: Extract<UpdateStatus, { state: 'available' }>
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="mt-2 ms-10 break-words text-settings-detail text-muted-foreground">
      {status.changelog?.release.description && (
        <p className="mb-1">{status.changelog.release.description}</p>
      )}
      <a
        href={releaseNotesUrl(status, status.version)}
        target="_blank"
        rel="noopener noreferrer"
        onClick={openAppHttpLinkFromAnchor}
        className="underline underline-offset-2 hover:text-foreground"
      >
        {t('auto.components.UpdateCard.44324ef542', 'Release notes')}
      </a>
    </div>
  )
}
