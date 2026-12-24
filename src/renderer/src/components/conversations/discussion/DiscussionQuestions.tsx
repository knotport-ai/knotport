// What still has to be answered before the two bots can agree, and what already was.
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { DiscussionQuestionView } from '../../../../../shared/conversations/discussion-records'
import { BotItemNeedsYouTag } from '../../bots/items/BotItemNeedsYouTag'
import { bot, person } from '../delegation-item-chain-step'
import type { ParticipantOf } from '../delegation-participants'
import { DelegationParticipantAvatar } from '../InlineDelegationSlots'
import { DiscussionReplyField } from './DiscussionReplyField'
import { DiscussionSection } from './DiscussionSection'

const ANSWER_MAX_CHARS = 4_000

export function DiscussionQuestions({
  questions,
  forViewer,
  canAnswer,
  viewerAccountId,
  peerBotName,
  participantOf,
  busy,
  onAnswer
}: {
  questions: readonly DiscussionQuestionView[]
  /** The ones that wait for the viewer. */
  forViewer: readonly string[]
  /** Either owner may answer for the bots. */
  canAnswer: boolean
  viewerAccountId: string
  /** The bot that a bot's question goes to. */
  peerBotName: (askedByBotId: string | null) => string
  participantOf: ParticipantOf
  busy: boolean
  onAnswer: (questionId: string, answer: string) => Promise<boolean>
}): React.JSX.Element | null {
  const t = useTranslate()
  const open = questions.filter((question) => question.open)
  const mine = open.filter(({ id }) => forViewer.includes(id))
  const others = open.filter(({ id }) => !forViewer.includes(id))
  const answered = questions.filter((question) => !question.open)
  if (questions.length === 0) {
    return null
  }
  const nameOf = (accountId: string | null): string =>
    accountId ? (participantOf(person(accountId))?.name ?? '') : ''
  return (
    <DiscussionSection
      title={t('people.discussion.questions.title', 'Questions')}
      detail={
        open.length > 0
          ? t('people.discussion.questions.open', '{{count}} open', { count: open.length })
          : t('people.discussion.questions.allAnswered', 'All answered')
      }
    >
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {[...mine, ...others, ...answered].map((question) => (
          <QuestionRow
            key={question.id}
            question={question}
            asker={question.askedByBotId ? participantOf(bot(question.askedByBotId)) : null}
            to={
              question.addressedTo === 'bot'
                ? peerBotName(question.askedByBotId)
                : question.addressedAccountId === viewerAccountId
                  ? t('people.discussion.questions.you', 'you')
                  : nameOf(question.addressedAccountId)
            }
            answeredBy={
              question.answeredBy
                ? (participantOf(
                    question.answeredBy.kind === 'bot' && question.answeredBy.botId
                      ? bot(question.answeredBy.botId)
                      : person(question.answeredBy.accountId ?? '')
                  )?.name ?? '')
                : ''
            }
            mine={forViewer.includes(question.id)}
            canAnswer={canAnswer}
            busy={busy}
            onAnswer={(answer) => onAnswer(question.id, answer)}
          />
        ))}
      </ul>
    </DiscussionSection>
  )
}

function QuestionRow({
  question,
  asker,
  to,
  answeredBy,
  mine,
  canAnswer,
  busy,
  onAnswer
}: {
  question: DiscussionQuestionView
  asker: ReturnType<ParticipantOf>
  to: string
  answeredBy: string
  mine: boolean
  canAnswer: boolean
  busy: boolean
  onAnswer: (answer: string) => Promise<boolean>
}): React.JSX.Element {
  const t = useTranslate()
  const [writing, setWriting] = useState(false)
  const answering = question.open && canAnswer && (mine || writing)
  return (
    <li
      data-discussion-question={question.id}
      data-question-state={question.open ? 'open' : 'answered'}
      className="flex gap-2"
    >
      <span className="mt-px shrink-0">
        {asker ? <DelegationParticipantAvatar participant={asker} size="item" /> : null}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <span className="min-w-0 truncate">
            {t('people.discussion.questions.asks', '{{bot}} asks {{name}}', {
              bot: asker?.name ?? '',
              name: to
            })}
          </span>
          {mine ? <BotItemNeedsYouTag intent={null} /> : null}
        </div>
        <p
          className={cn(
            'm-0 text-[13px] leading-[19px] break-words whitespace-pre-wrap',
            question.open ? 'font-medium text-foreground' : 'text-muted-foreground'
          )}
        >
          {question.question}
        </p>
        {question.answer ? (
          <p className="m-0 text-[13px] leading-[19px] break-words whitespace-pre-wrap text-foreground">
            <span className="text-muted-foreground">{answeredBy}:</span> {question.answer}
          </p>
        ) : null}
        {answering ? (
          <DiscussionReplyField
            label={t('people.discussion.questions.answerLabel', 'Your answer')}
            placeholder={t('people.discussion.questions.placeholder', 'Write an answer')}
            send={t('people.discussion.questions.answer', 'Answer')}
            maxLength={ANSWER_MAX_CHARS}
            busy={busy}
            autoFocus={writing}
            onSend={onAnswer}
            {...(mine
              ? {}
              : {
                  cancel: t('people.discussion.cancel', 'Cancel'),
                  onCancel: () => setWriting(false)
                })}
          />
        ) : question.open && canAnswer ? (
          <Button
            type="button"
            variant="link-muted"
            size="inlineText"
            className="self-start"
            onClick={() => setWriting(true)}
          >
            {t('people.discussion.questions.answerForBot', 'Answer it yourself')}
          </Button>
        ) : null}
      </div>
    </li>
  )
}
