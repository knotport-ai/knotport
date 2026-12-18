import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import type {
  SharedTaskView,
  TaskQuestionLine,
  TaskQuestionSnapshot
} from '../../../../../shared/bots/shared-task-approval'
import { answerSharedTaskQuestion } from './shared-task-requests-store'

export function QuestionLineControls({
  view,
  ask,
  lineIndex,
  line
}: {
  view: SharedTaskView
  ask: TaskQuestionSnapshot
  lineIndex: number
  line: TaskQuestionLine
}): React.JSX.Element {
  const t = useTranslate()
  const [text, setText] = useState('')
  const [picked, setPicked] = useState<number[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)

  const reply = [
    ...picked.map((index) => line.options[index]?.label ?? '').filter(Boolean),
    text.trim()
  ]
    .filter(Boolean)
    .join(', ')

  const submit = async (optionIndex?: number): Promise<void> => {
    if (busy || !ask.waiting || line.answered) {
      return
    }
    setBusy(true)
    setError(false)
    try {
      await answerSharedTaskQuestion({
        itemUid: view.origin.uid,
        event: ask.event,
        line: lineIndex,
        ...(optionIndex === undefined ? { text: reply } : { option: optionIndex })
      })
      setText('')
      setPicked([])
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-1.5">
      <div className="text-[13px] font-medium text-foreground [overflow-wrap:anywhere]">
        {ask.lines.length > 1 ? `${lineIndex + 1}. ${line.question}` : line.question}
      </div>
      {line.answered ? (
        <div role="status" className="text-xs text-muted-foreground">
          {line.answerText
            ? t('sharedTask.answeredWith', 'Answered · {{answer}}', { answer: line.answerText })
            : t('sharedTask.answered', 'Answered')}
        </div>
      ) : !ask.waiting ? (
        <div role="status" className="text-xs text-muted-foreground">
          {ask.ended === 'replaced'
            ? t('bots.items.ask.replacedByNewer', 'Replaced by a newer question')
            : t('sharedTask.resolved', 'No longer pending')}
        </div>
      ) : (
        <form
          className="flex flex-wrap items-center gap-1.5"
          onSubmit={(event) => {
            event.preventDefault()
            if (reply) {
              void submit()
            }
          }}
        >
          {line.options.map((option, index) => (
            <Button
              key={option.label}
              type="button"
              variant={option.recommended && !line.multi ? 'default' : 'outline'}
              size="sm"
              title={option.detail}
              disabled={busy}
              aria-pressed={line.multi ? picked.includes(index) : undefined}
              onClick={() => {
                if (line.multi) {
                  setPicked((previous) =>
                    previous.includes(index)
                      ? previous.filter((entry) => entry !== index)
                      : [...previous, index]
                  )
                } else {
                  void submit(index)
                }
              }}
            >
              {option.label}
            </Button>
          ))}
          <input
            className="h-7 min-w-28 flex-1 rounded-md border border-border bg-background/80 px-2 text-xs text-foreground placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
            aria-label={line.question}
            placeholder={t('sharedTask.replyPlaceholder', 'Reply…')}
            value={text}
            maxLength={4000}
            onChange={(event) => setText(event.target.value)}
            disabled={busy}
          />
          <Button type="submit" size="sm" disabled={busy || !reply || reply.length > 4000}>
            {t('sharedTask.reply', 'Reply')}
          </Button>
          {error ? (
            <span role="alert" className="w-full text-xs text-destructive">
              {t('sharedTask.checkTask', 'This request changed. Check the original task.')}
            </span>
          ) : null}
        </form>
      )}
    </div>
  )
}
