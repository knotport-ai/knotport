import { useTranslate } from '@/i18n/use-translate'

export function SshTargetsEmptyState(): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="border-t border-settings-divider py-3.5 text-sm text-muted-foreground">
      {t('auto.components.settings.SshPane.c0f1c80166', 'No SSH targets configured.')}
    </div>
  )
}
