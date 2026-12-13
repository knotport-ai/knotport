import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { PaneCard } from '../tab-group/panel/PaneCard'
import { tabGroupPaneFrameAttributes } from '../tab-group/panel/tab-group-frame'

const ROWS = [
  { own: false, width: 'w-2/5' },
  { own: true, width: 'w-1/3' },
  { own: false, width: 'w-1/2' }
] as const

/** Stands in for a People or group chat while its page loads, so the pane is never blank. */
export function ConversationPageSkeleton(): React.JSX.Element {
  const t = useTranslate()
  return (
    <PaneCard {...tabGroupPaneFrameAttributes(false)} data-conversation-page-skeleton="">
      <div role="status" className="flex h-full min-h-0 flex-col bg-chat-canvas">
        <span className="sr-only">{t('people.chat.loading', 'Loading messages…')}</span>
        <div aria-hidden="true" className="flex min-h-0 flex-1 flex-col px-4 pt-11 pb-4 sm:px-5">
          <div className="mx-auto flex w-full max-w-(--chat-content-max-width) flex-1 flex-col justify-end gap-4 pb-6">
            {ROWS.map((row) => (
              <div
                key={row.width}
                className={cn('flex flex-col gap-2', row.own ? 'items-end' : 'items-start')}
              >
                <div className={cn('h-3 rounded bg-muted', row.width)} />
                <div className={cn('h-3 rounded bg-muted/60', row.own ? 'w-1/4' : 'w-1/3')} />
              </div>
            ))}
          </div>
          <div className="mx-auto h-[4.5rem] w-full max-w-(--chat-content-max-width) rounded-xl border border-border/60 bg-muted/30" />
        </div>
      </div>
    </PaneCard>
  )
}
