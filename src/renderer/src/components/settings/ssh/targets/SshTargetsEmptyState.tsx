import { useTranslate } from '@/i18n/use-translate'

export function SshTargetsEmptyState(): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex items-center justify-center rounded-settings-group bg-surface-inner px-3 py-5 text-sm text-badge-neutral">
      {t('auto.components.settings.SshPane.c0f1c80166', 'No SSH targets configured.')}
    </div>
  )
}
