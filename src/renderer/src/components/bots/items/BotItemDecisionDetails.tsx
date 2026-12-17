import { useId, useState } from 'react'
import { ChevronDown, FileText } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { createMarkdownFenceTracker } from '../../../../../shared/markdown/markdown-fence-scanner'
import { formatPlainTextPreview } from '../../../../../shared/text/markdown-preview'
import { BotItemMarkdown } from './BotItemMarkdown'

// Preview document titles from their own source. A task title or a heading in the
// live description must never stand in for what the author submitted.
function summary(text: string): React.ReactNode {
  const fence = createMarkdownFenceTracker()
  const headings: string[] = []
  for (const line of text.split('\n')) {
    if (fence.consume(line) || fence.insideFence || !/^ {0,3}#\s/.test(line)) {
      continue
    }
    headings.push(formatPlainTextPreview(line, { maxLength: 72 }))
    if (headings.length > 2) {
      break
    }
  }
  if (!headings.length) {
    return formatPlainTextPreview(text, { maxLength: 160 })
  }
  const first = text.split('\n', 1)[0]!
  const lead = /^ {0,3}#\s/.test(first) ? '' : formatPlainTextPreview(first, { maxLength: 140 })
  return (
    <>
      <span className="block font-semibold">
        {headings.slice(0, 2).join(' · ')}
        {headings.length > 2 ? ' …' : null}
      </span>
      {lead}
    </>
  )
}

function ReviewText({
  label,
  text,
  expanded,
  toggle
}: {
  label: string
  text: string
  expanded: boolean
  toggle: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const panel = useId()
  return (
    // A disabled fieldset prevents replies offline. A native disclosure still opens cached text.
    <details
      open={expanded}
      onToggle={(event) => {
        // Keep the opened text in view without moving keyboard focus.
        const details = event.currentTarget
        if (details.open) {
          details.scrollIntoView({ block: 'nearest' })
        }
      }}
      className="overflow-hidden rounded-lg bg-foreground/5"
    >
      <summary
        aria-expanded={expanded}
        aria-controls={panel}
        className="block w-full cursor-pointer list-none [&::-webkit-details-marker]:hidden px-2.5 py-2 text-left text-xs font-medium hover:bg-foreground/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
        onClick={(event) => {
          // Keep both disclosures in sync when switching between the two sources.
          event.preventDefault()
          event.stopPropagation()
          toggle()
        }}
      >
        <span className="flex items-center gap-1.5">
          <FileText className="size-3.5 shrink-0" aria-hidden />
          <span>{label}</span>
          <span className="ml-auto shrink-0 text-2xs">
            {expanded
              ? t('bots.items.view.showLess', 'Show less')
              : t('bots.items.view.showMore', 'Show more')}
          </span>
          <ChevronDown
            aria-hidden
            className={expanded ? 'size-3.5 shrink-0 rotate-180' : 'size-3.5 shrink-0'}
          />
        </span>
        {!expanded ? (
          <span className="mt-1 block text-[12.5px] font-normal leading-normal">
            {summary(text)}
          </span>
        ) : null}
      </summary>
      {/* The pane's floating jump button must clear the last line at the end of a long read. */}
      <div
        key={expanded ? 'open' : 'closed'}
        id={panel}
        hidden={!expanded}
        role="region"
        aria-label={label}
        tabIndex={0}
        className="scrollbar-sleek max-h-[36vh] select-text overflow-auto overscroll-contain bg-card/80 px-3 pt-2.5 pb-16 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
      >
        {expanded ? <BotItemMarkdown text={text} /> : null}
      </div>
    </details>
  )
}

export function BotItemDecisionDetails({
  context,
  description,
  descriptionChanged
}: {
  context: string
  description: string | null
  descriptionChanged: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const submitted = context.trim().replace(/\r\n?/g, '\n')
  const current = description?.trim().replace(/\r\n?/g, '\n') ?? ''
  // A request can include the whole description between an introduction and a final note.
  // Match only complete paragraphs, never a partial line or a coincidental substring.
  const reference = current && !`\n\n${submitted}\n\n`.includes(`\n\n${current}\n\n`)
  // Track the text being read. A refresh must not swap in a different draft under the reader.
  const [reading, setReading] = useState<string | null>(null)
  const [initialDescription] = useState(current)
  const changed = descriptionChanged || current !== initialDescription
  const short = submitted.length <= 200 && !submitted.includes('\n')
  const missing =
    !submitted && !current
      ? t('bots.items.review.missing', 'No details were submitted and the task has no description.')
      : !submitted
        ? t(
            'bots.items.review.noText',
            'No review text was submitted. Confirm the version before deciding.'
          )
        : null
  const warning = changed
    ? t('bots.items.review.changed', 'The task description changed after this request.')
    : submitted && short && reference
      ? t(
          'bots.items.review.confirm',
          'The description can change. Check the version before deciding.'
        )
      : null
  const submittedLabel = t('bots.items.review.submitted', 'Submitted text')
  return (
    <div
      data-bot-item-decision-details=""
      className="mb-2.5 space-y-2 [overflow-wrap:anywhere]"
      onKeyDown={(event) => {
        // Leave Space to the disclosure or the scroll region, never the comment box.
        if (event.key === ' ' || event.key === 'Enter') {
          event.stopPropagation()
        }
      }}
    >
      {missing || warning ? (
        <p
          role="status"
          className="border-l-2 border-agent-question pl-2 text-xs font-medium leading-normal"
        >
          {missing ? <span className="block">{missing}</span> : null}
          {warning}
        </p>
      ) : null}
      {submitted ? (
        short ? (
          <div>
            <div className="mb-0.5 text-xs font-medium">{submittedLabel}</div>
            <BotItemMarkdown text={submitted} className="text-foreground/80" />
          </div>
        ) : (
          <ReviewText
            label={submittedLabel}
            text={submitted}
            expanded={reading === submitted}
            toggle={() => setReading(reading === submitted ? null : submitted)}
          />
        )
      ) : null}
      {reference ? (
        <ReviewText
          label={t('bots.items.review.reference', 'Current task description · Reference only')}
          text={current}
          expanded={reading === current}
          toggle={() => setReading(reading === current ? null : current)}
        />
      ) : null}
    </div>
  )
}
