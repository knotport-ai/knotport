import { ForwardedMarkdown } from './ForwardedMarkdown'
import { RecordMedia } from './RecordMedia'
import { useMemo, useState } from 'react'
import { ChevronRight, Forward, Paperclip } from 'lucide-react'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import { useTranslate } from '@/i18n/use-translate'
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog'
import { cn } from '@/lib/class-names'
import { buildSenderNameClasses } from '../bots/rail/group-rail-sender-color'
import { messageTime, type ForwardRecord } from './message-batch'

const clockOptions = { timeStyle: 'short' } satisfies Intl.DateTimeFormatOptions

export function ForwardRecordCard({
  record,
  source,
  note
}: {
  record: ForwardRecord
  source: string | null
  note: string | null
}) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const count = record.entries.length
  const nameClasses = useMemo(
    () => buildSenderNameClasses(record.entries.map((entry) => entry.authorName)),
    [record.entries]
  )
  const title = source || t('batch.record', 'Forwarded record')
  return (
    <>
      {note && <p className="mb-1 whitespace-pre-wrap break-words">{note}</p>}
      <button type="button" className="message-record" onClick={() => setOpen(true)}>
        <span className="mb-2 flex items-center gap-2 text-xs text-muted-foreground">
          <Forward className="size-3.5" />
          {t('batch.record', 'Forwarded record')}
          <span className="ml-auto">{t('batch.count', '{{count}} messages', { count })}</span>
          <ChevronRight className="size-4" />
        </span>
        <strong className="mb-1 block truncate text-sm font-semibold">{title}</strong>
        {record.entries.slice(0, 2).map((entry) => (
          <small key={entry.sequence} className="flex items-center gap-2 leading-5">
            <b className={cn('max-w-24 truncate font-medium', nameClasses.get(entry.authorName))}>
              {entry.authorName}
            </b>
            <span className="flex-1 truncate">{entry.body || entry.media?.[0]?.name}</span>
            {!!entry.media?.length && (
              <span className="flex max-w-32 items-center gap-1">
                <Paperclip className="size-3 shrink-0" />
                <span className="truncate">
                  {entry.body ? entry.media[0]?.name : entry.media.length}
                </span>
              </span>
            )}
            <time className="text-xs">
              {entry.timestamp !== null
                ? uiDateTimeFormat(clockOptions).format(entry.timestamp)
                : null}
            </time>
          </small>
        ))}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent surface="message-record" showCloseButton>
          <div className="shrink-0 px-6.5 pt-6 pb-3">
            <DialogTitle className="mr-6">{title}</DialogTitle>
            <DialogDescription>
              {t('batch.count', '{{count}} messages', { count })}
            </DialogDescription>
          </div>
          {/* Focusable, so arrow keys scroll the record as soon as it opens. */}
          <div
            role="region"
            aria-label={title}
            tabIndex={0}
            data-forward-record-body=""
            className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6.5 pt-2 pb-6 outline-none scrollbar-sleek"
          >
            {record.entries.map((entry) => (
              <article key={entry.sequence} className="break-words">
                <b className={nameClasses.get(entry.authorName)}>{entry.authorName}</b>{' '}
                <small>{messageTime(entry.timestamp)}</small>
                {entry.body && (
                  <div className="mt-1 min-w-0 select-text">
                    <ForwardedMarkdown content={entry.body} />
                  </div>
                )}
                {entry.media?.map((file) => (
                  <RecordMedia key={file.slot} file={file} />
                ))}
              </article>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
