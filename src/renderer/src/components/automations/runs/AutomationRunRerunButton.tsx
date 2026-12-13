import { RefreshCw } from 'lucide-react'
import { RailPageSecondaryButton } from '@/components/rail-page/RailPageHeader'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'

/** The run page's header action; its label folds away when the page is narrow. */
export function AutomationRunRerunButton({
  pending,
  onRerun
}: {
  pending: boolean
  onRerun: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const label = t('auto.components.automations.AutomationsPage.295698292f', 'Rerun')
  return (
    <RailPageSecondaryButton
      icon={<RefreshCw className={cn('size-3.5', pending && 'motion-safe:animate-spin')} />}
      label={label}
      aria-label={label}
      disabled={pending}
      aria-busy={pending || undefined}
      onClick={onRerun}
    />
  )
}
