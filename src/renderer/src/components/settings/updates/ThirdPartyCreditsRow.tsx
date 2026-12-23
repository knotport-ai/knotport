import type React from 'react'
import { ExternalLink } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { SearchableSetting } from '../section-layout/SearchableSetting'

/** Required by the EcoGPT Attribution License: a visible credit with this exact link. */
export const ECOGPT_URL = 'https://ecogpt.com'

export function ThirdPartyCreditsRow(): React.JSX.Element {
  const t = useTranslate()
  const title = t('settings.about.credits.title', 'Credits')
  const description = t(
    'settings.about.credits.description',
    'Documents are set in Slop Sans and Inter. Cliché marking is built with DualDet-v3-9B by EcoGPT.'
  )
  return (
    <SearchableSetting title={title} description={description}>
      <div className="flex items-center justify-between gap-x-3">
        <div className="min-w-0">
          <div className="text-sm font-medium">{title}</div>
          <p className="text-settings-detail text-muted-foreground">{description}</p>
        </div>
        <Button
          type="button"
          variant="ghost-muted"
          size="xs"
          title={ECOGPT_URL}
          onClick={() => void window.api.shell.openUrl(ECOGPT_URL)}
        >
          <ExternalLink />
          EcoGPT
        </Button>
      </div>
    </SearchableSetting>
  )
}
