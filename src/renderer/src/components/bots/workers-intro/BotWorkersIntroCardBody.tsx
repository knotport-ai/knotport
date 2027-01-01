import { Network } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { NoticeCloseButton } from '@/components/ui/notice-close-button'
import { useTranslate } from '@/i18n/use-translate'

const HEADING_ID = 'bot-workers-intro-heading'

export function BotWorkersIntroCardBody({
  onOpenSettings,
  onDismiss
}: {
  onOpenSettings: () => void
  onDismiss: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Card role="complementary" aria-labelledby={HEADING_ID} className="relative">
      <NoticeCloseButton label={t('bots.workersIntro.dismiss', 'Dismiss')} onClick={onDismiss} />
      <CardHeader>
        <div className="flex items-center gap-2">
          <Network className="size-4 text-muted-foreground" aria-hidden="true" />
          <CardTitle id={HEADING_ID}>
            {t('bots.workersIntro.title', 'Your bot handed this to a worker')}
          </CardTitle>
        </div>
      </CardHeader>
      <CardContent>
        <div className="space-y-3">
          <CardDescription>
            {t(
              'bots.workersIntro.description',
              'Longer work runs in a separate agent, so you can keep talking to your bot. Your bot tells you in its chat when the work is done.'
            )}
          </CardDescription>
          <Button size="sm-notice" variant="secondary" onClick={onOpenSettings}>
            {t('bots.workersIntro.openSettings', 'Open settings')}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
