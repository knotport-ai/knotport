import { NoticeSlot } from '@/components/ui/notice-slot'
import { useTranslate } from '@/i18n/use-translate'

/** Says once that the extension list on screen is the last read, because the newest read was refused. */
export function BrowserExtensionsRefreshNotice({ open }: { open: boolean }): React.JSX.Element {
  const t = useTranslate()
  return (
    <NoticeSlot open={open}>
      <p role="status" className="text-xs text-muted-foreground">
        {t(
          'emptyState.settings.extensionsRefreshFailed',
          'Couldn’t refresh extensions. Showing the last read.'
        )}
      </p>
    </NoticeSlot>
  )
}
