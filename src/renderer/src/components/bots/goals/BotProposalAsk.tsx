// What the bot would do on a yes, in its own words: the whole of what its owner agrees to. A long one is
// cut at four lines with Show more, so none of it is ever out of reach.
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { GoalProposalView } from '../../../../../shared/bots/bot-goal-views'

export function BotProposalAsk({
  proposal: { ask, title }
}: {
  proposal: Pick<GoalProposalView, 'ask' | 'title'>
}): React.JSX.Element | null {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [cut, setCut] = useState(false)
  const body = useRef<HTMLParagraphElement | null>(null)
  const id = useId()
  const text = ask.trim()
  // Measured, since four lines depend on the pane's width.
  useLayoutEffect(() => {
    const node = body.current
    if (!node || open) {
      return
    }
    const measure = (): void => setCut(node.scrollHeight > node.clientHeight + 1)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [text, open])
  // The title already said it.
  if (text === '' || text === title.trim()) {
    return null
  }
  return (
    <div className="text-xs leading-[max(18px,1.5em)]">
      <p
        ref={body}
        id={id}
        className={cn('whitespace-pre-line [overflow-wrap:anywhere]', !open && 'line-clamp-4')}
      >
        {t('bots.goals.willDo', 'Will do: {{ask}}', { ask: text })}
      </p>
      {cut || open ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          className="rounded-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
          onClick={() => setOpen(!open)}
        >
          {open
            ? t('bots.items.view.showLess', 'Show less')
            : t('bots.items.view.showMore', 'Show more')}
        </button>
      ) : null}
    </div>
  )
}
