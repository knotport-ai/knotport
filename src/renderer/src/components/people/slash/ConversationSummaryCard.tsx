// The `/summarize` card over the composer. It is yours alone; Post to chat is the one way its text
// reaches anyone else.
import { Copy, X } from 'lucide-react'
import { toast } from 'sonner'
import { NotebookText } from '@/components/icons/motion-line-icons'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useTranslate } from '@/i18n/use-translate'
import type { ConversationSummary } from './use-conversation-summary'

const PREFIX = 'people.chat.slash.summary'

export function ConversationSummaryCard({
  summary,
  disabled = false,
  onPost
}: {
  summary: ConversationSummary
  /** The chat takes no messages now, so the summary stays yours. */
  disabled?: boolean
  onPost: (text: string) => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const { state, close } = summary
  if (state.phase === 'idle') {
    return null
  }
  const title =
    state.phase === 'ready' && state.botName
      ? t(`${PREFIX}.titleBy`, 'Summary by {{bot}}', { bot: state.botName })
      : t(`${PREFIX}.title`, 'Summary')
  const copy = (text: string): void => {
    void window.api?.ui
      ?.writeClipboardText(text)
      .then(() => toast.success(t(`${PREFIX}.copied`, 'Summary copied')))
  }
  return (
    <section
      aria-label={title}
      aria-live="polite"
      data-conversation-summary={state.phase}
      className="knotport-popover-glass mb-1.5 flex flex-col gap-2 rounded-[14px] pt-2 pr-2 pb-2.5 pl-3.5 text-popover-foreground"
    >
      <header className="flex min-w-0 items-center gap-2 text-xs">
        <NotebookText aria-hidden strokeWidth={1.6} className="size-4 shrink-0" />
        <span className="min-w-0 truncate font-medium">{title}</span>
        <span className="shrink-0 text-muted-foreground">
          {t(`${PREFIX}.onlyYou`, 'Only you can see this')}
        </span>
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-xs"
          className="ml-auto shrink-0"
          aria-label={t(`${PREFIX}.close`, 'Close summary')}
          onClick={close}
        >
          <X />
        </Button>
      </header>
      {state.phase === 'loading' ? (
        <p className="flex items-center gap-2 pr-1.5 text-[13px] text-muted-foreground">
          <LoadingSpinner className="size-3.5" />
          {t(`${PREFIX}.loading`, 'Summarizing recent messages…')}
        </p>
      ) : null}
      {state.phase === 'failed' ? (
        <p className="pr-1.5 text-[13px] text-muted-foreground">
          {state.reason === 'no-bot'
            ? t(`${PREFIX}.noBot`, 'Set up a Bot on this computer to summarize chats.')
            : state.reason === 'empty'
              ? t(`${PREFIX}.empty`, 'Nothing to summarize yet.')
              : t(`${PREFIX}.failed`, "Couldn't summarize this chat. Try again.")}
        </p>
      ) : null}
      {state.phase === 'ready' ? (
        <>
          <div className="scrollbar-sleek max-h-48 overflow-y-auto pr-1.5 text-[13px] leading-[1.5] whitespace-pre-wrap">
            {state.text}
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="xs"
              disabled={disabled}
              onClick={() => {
                onPost(state.text)
                close()
              }}
            >
              {t(`${PREFIX}.post`, 'Post to chat')}
            </Button>
            <Button type="button" size="xs" variant="ghost-muted" onClick={() => copy(state.text)}>
              <Copy />
              {t(`${PREFIX}.copy`, 'Copy')}
            </Button>
          </div>
        </>
      ) : null}
    </section>
  )
}
