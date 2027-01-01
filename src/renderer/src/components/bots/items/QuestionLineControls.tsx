import { BotItemAnswerBlock } from './BotItemAnswerBlock'
import { sendDecision } from './decision-writes'
import { Check, Star } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { botItemCommentFiles } from '../../../../../shared/bots/bot-item-comment-files'
import type {
  SharedTaskView,
  TaskQuestionLine,
  TaskQuestionSnapshot
} from '../../../../../shared/bots/shared-task-approval'
import {
  isAbsoluteChatPath,
  nativeChatTextAttachmentParts
} from '../../../../../shared/native-chat/attachments/native-chat-text-attachment-references'
import { basename } from '@/lib/path'
import { BotItemCommentFiles } from './BotItemCommentFiles'
import { BotItemAttachments } from './BotItemAttachments'
import { BotItemNumberedQuestion } from './BotItemNumberedQuestion'
import { BOT_ITEM_OPEN_QUESTION_BLOCK } from './BotItemQuickReplyRows'
import { botFailureMessage } from '../bot-presentation'
import { answerSharedTaskQuestion } from './shared-task-requests-store'

// Stored attachments can use chat previews. Other absolute references are
// links only, so merely displaying a mirror never reads an arbitrary file.
export function mirroredText(text: string) {
  const { words, files } = botItemCommentFiles(text)
  const parts = nativeChatTextAttachmentParts(words, true, isAbsoluteChatPath)
  const paths = [...new Set(parts.flatMap((part) => part.path ?? []))]
  return {
    words: parts
      .map((part) => (part.path ? '' : part.text))
      .join('')
      .trim(),
    attachments:
      files.length || paths.length ? (
        <>
          {files.length ? <BotItemAttachments images={[]} paths={files} /> : null}
          <BotItemCommentFiles paths={paths} />
        </>
      ) : null
  }
}

function optionText(text: string): string {
  return nativeChatTextAttachmentParts(text, true, isAbsoluteChatPath)
    .map((part) => (part.path ? basename(part.path) : part.text))
    .join('')
}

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
  const [error, setError] = useState<string | null>(null)

  const prompt = mirroredText(line.question)
  const answer = mirroredText(line.answerText ?? '')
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
    setError(null)
    try {
      const open = ask.lines.flatMap((part, index) => (part.answered ? [] : [index]))
      const words = optionIndex === undefined ? reply : (line.options[optionIndex]?.label ?? '')
      await sendDecision(
        { hostId: 'local', id: view.origin.botId },
        { uid: view.origin.uid, askId: ask.eventId, lines: [lineIndex], open, words },
        () =>
          answerSharedTaskQuestion({
            itemUid: view.origin.uid,
            event: ask.event,
            line: lineIndex,
            ...(optionIndex === undefined ? { text: reply } : { option: optionIndex })
          })
      )
      setText('')
      setPicked([])
    } catch (cause) {
      setError(
        botFailureMessage(cause) ??
          t('sharedTask.checkTask', 'This request changed. Check the original task.')
      )
    } finally {
      setBusy(false)
    }
  }

  const question = prompt.words || t('bots.items.status.needsYou', 'Needs you')
  return (
    <div className="space-y-1.5">
      <BotItemNumberedQuestion
        number={ask.lines.length > 1 ? lineIndex + 1 : null}
        className="text-[13.5px] leading-5 font-medium text-foreground [overflow-wrap:anywhere]"
      >
        {question}
      </BotItemNumberedQuestion>
      {prompt.attachments}
      {line.answered ? (
        <BotItemAnswerBlock>
          {answer.words ? <p className="whitespace-pre-line text-balance">{answer.words}</p> : null}
          {answer.attachments}
        </BotItemAnswerBlock>
      ) : !ask.waiting ? (
        <div role="status" className="text-xs text-muted-foreground">
          {ask.ended === 'replaced'
            ? t('bots.items.ask.replacedByNewer', 'Replaced by a newer question')
            : t('sharedTask.resolved', 'No longer pending')}
        </div>
      ) : (
        <form
          aria-label={question}
          className={BOT_ITEM_OPEN_QUESTION_BLOCK}
          onSubmit={(event) => {
            event.preventDefault()
            if (reply) {
              void submit()
            }
          }}
        >
          {line.options.map((option, index) => (
            <button
              key={option.label}
              type="button"
              className="mb-1 flex min-h-8 w-full items-center gap-2 rounded-md bg-background px-2 py-1.5 text-left text-[13px] font-medium text-foreground shadow-sm hover:bg-background/80 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-60 aria-pressed:bg-primary aria-pressed:text-primary-foreground dark:bg-muted/80 dark:hover:bg-muted dark:aria-pressed:bg-primary"
              title={option.detail ? optionText(option.detail) : undefined}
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
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                {optionText(option.label)}
                {option.detail ? (
                  <span className="block text-xs font-normal opacity-75">
                    {optionText(option.detail)}
                  </span>
                ) : null}
              </span>
              {line.multi && picked.includes(index) ? (
                <Check className="size-4" aria-hidden />
              ) : option.recommended ? (
                <Star className="size-3.5 fill-current text-theme-accent" aria-hidden />
              ) : null}
            </button>
          ))}
          <div className="flex items-center gap-1.5">
            <input
              className="h-8 min-w-0 flex-1 rounded-md bg-background/85 px-2 text-[13px] text-foreground placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
              aria-label={question}
              placeholder={t('bots.items.ask.yourAnswer', 'Your answer…')}
              value={text}
              maxLength={4000}
              onChange={(event) => setText(event.target.value)}
              disabled={busy}
            />
            <Button type="submit" size="xs" disabled={busy || !reply || reply.length > 4000}>
              {t('bots.items.ask.sendOther', 'Send answer')}
            </Button>
          </div>
          {error ? (
            <span role="alert" className="w-full text-xs text-destructive">
              {error}
            </span>
          ) : null}
        </form>
      )}
    </div>
  )
}
