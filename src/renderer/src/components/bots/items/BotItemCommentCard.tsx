// A comment in an item's Activity: one quiet surface for every author, with avatar, name and time, then
// the text as Markdown, its images and its file links. An agent's Needs you question is a comment too:
// its body and attachments, then its question footer (BotItemQuestionLines). A reply to a question quotes it, and leads back to it.
// Older plain comments clamp to 3 lines behind an Underlined Show more control; the latest bot comment shows whole.
// Open decisions separate submitted text from the current task description. Other open asks show their
// context over the question and reply rows.
// Answered, a one-question ask folds to "Answered <question>", which opens the whole comment again;
// the owner's answer stays its own card.
import { useContext, useLayoutEffect, useRef, useState } from 'react'
import { ChevronRight, CornerDownRight } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { Bot } from '../../../../../shared/bot-types'
import { botItemCommentImages, type BotItem } from '../../../../../shared/bots/bot-items'
import { botItemCommentFiles } from '../../../../../shared/bots/bot-item-comment-files'
import { sliceAtCodeUnitLimit } from '../../../../../shared/text/surrogate-safe-text-slice'
import { useNativeChatMessageTimeLabel } from '../../native-chat/messages/rows/NativeChatMessageTimestamp'
import { BotItemAttachments } from './BotItemAttachments'
import { stripSentImagePromptMarkers } from '../../../../../shared/native-chat/transcript/images/native-chat-sent-image-prompt-markers'
import {
  BotItemActivityCard,
  BotItemDirectory,
  BotItemActorAvatar,
  isViewerOwnerActor
} from './BotItemActivityCard'
import { BotItemClampedText } from './BotItemClampedText'
import { BotItemDecisionDetails } from './BotItemDecisionDetails'
import { BotItemDismissButton } from './BotItemDismissButton'
import { BotItemRequestChangesButton, botItemQuietDeliveryId } from './BotItemQuietDelivery'
import { BotItemMarkdown } from './BotItemMarkdown'
import { BotItemStatusGlyph } from './BotItemStatusGlyph'
import type { BotItemActivityEntry } from '../../../../../shared/bots/bot-item-activity'
import {
  botItemActorName,
  botItemCommentActor
} from '../../../../../shared/bots/bot-item-actor-name'
import { botItemQuestionLine, botItemQuestionShape } from '../../../../../shared/bots/bot-item-ask'
import {
  botItemIsDelivery,
  botItemOwnerActionLabel,
  resolveBotItemOwnerActionFromEventData,
  type BotItemOwnerActionKind
} from '../../../../../shared/bots/bot-item-owner-action'
import { botItemAnswerWords } from '../../../../../shared/bots/bot-item-answer-lines'
import { BotItemReplacesNote } from './BotItemReplacesNote'
import { BotItemQuestionLines } from './BotItemQuestionLines'
import { BOT_ITEM_COMMENT_ATTRIBUTE } from './bot-item-comment-reveal'
import { botItemHeldAnswersScope } from './bot-item-held-answers'
import type { BotItemQuickReplyActions } from './use-bot-item-question-steps'
import { botItemDeliveryRevisionMarkOf } from '../../../../../shared/bots/bot-item-delivery-revision'
import { BotItemDeliveryMark } from './BotItemDeliveryMark'

function NeedsYouTag({
  intent,
  delivery = false
}: {
  intent: BotItemOwnerActionKind | null
  /** A delivery for the owner's acceptance: Accept closes the item. */
  delivery?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const label = intent
    ? botItemOwnerActionLabel(intent, t, delivery)
    : t('bots.items.status.needsYou', 'Needs you')
  return (
    <span
      data-owner-action-intent={intent ?? 'legacy'}
      data-owner-action-delivery={delivery ? 'true' : undefined}
      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap py-px text-2xs font-medium leading-4 text-agent-question-text not-dark:in-data-[item-activity-tone=owner-action]:[--agent-question-text:var(--color-orange-800)]"
    >
      <BotItemStatusGlyph status="needs_you" />
      {label}
    </span>
  )
}

type CommentEntry = Pick<
  Extract<BotItemActivityEntry, { kind: 'comment' }>,
  'event' | 'replyTo' | 'answers' | 'byOrder' | 'ended' | 'beside'
> & { waiting?: boolean }

export function BotItemCommentCard({
  bot,
  item,
  entry,
  onJump,
  liveAskId,
  failed,
  localPreviews,
  localFileNames,
  quickReplies,
  descriptionChanged = false,
  latest = false
}: {
  bot: Bot
  item: BotItem
  entry: CommentEntry
  /** Scrolls to and focuses another comment, by its event id. */
  onJump?: (eventId: string) => void
  /** The ask the item waits on now, which a replaced ask leads to. */
  liveAskId?: string | null
  /** A comment sent from the box that the host refused. */
  failed?: { retry: () => void; discard: () => void }
  localPreviews?: readonly string[]
  localFileNames?: readonly string[]
  /** On the question the item waits on, until the owner replies. */
  quickReplies?: BotItemQuickReplyActions
  /** The newest bot comment in the Activity: shows in full without clamping. */
  latest?: boolean
  descriptionChanged?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const { event, replyTo } = entry
  const waiting = entry.waiting === true
  const [unfolded, setUnfolded] = useState(false)
  const images = botItemCommentImages(event.data)
  const shape = botItemQuestionShape(event.data)
  const total = shape.decisions.length
  const sent = quickReplies?.sent?.get(event.id)
  // Per line, its answer: a comment's, or a send's on its way.
  const lineWords = shape.decisions.map((_, index) => {
    const answer = entry.answers?.[index]
    return answer ? botItemAnswerWords(shape, index, answer.data) : (sent?.[index] ?? null)
  })
  const answeredCount = lineWords.filter(Boolean).length
  const steps = quickReplies?.steps?.askId === event.id ? quickReplies.steps : null
  // A pending write can fail or be replaced. Keep its text visible until confirmed.
  const postedCount = shape.decisions.filter((_, index) => entry.answers?.[index]).length
  const done =
    total > 0 && (postedCount === total || (entry.ended === 'skipped' && postedCount > 0 && !sent))
  const folded = done && !unfolded
  const body = useRef<HTMLDivElement | null>(null)
  const summary = useRef<HTMLButtonElement | null>(null)
  const article = useRef<HTMLDivElement | null>(null)
  // Folding hides what had focus (Send, a reply row, Other…): focus goes to the summary instead, so
  // the pane's keys keep working. A send that fails unfolds it again: focus goes to the card.
  const wasFolded = useRef(folded)
  useLayoutEffect(() => {
    const active = document.activeElement
    // Only when it folds here: a card already folded as the item opens never takes focus.
    if (
      folded &&
      !wasFolded.current &&
      (active === document.body || (active && body.current?.contains(active)))
    ) {
      summary.current?.focus({ preventScroll: true })
    } else if (!folded && wasFolded.current && active === document.body) {
      article.current?.focus({ preventScroll: true })
    }
    wasFolded.current = folded
  }, [folded])
  // The open ask with reply rows: its context reads muted over them.
  const rows = waiting && quickReplies !== undefined && !done && (total === 1 || steps !== null)
  // Its images show after the words, so the [Image #N] its send wrote go, as in chat's sent messages.
  // Its files show as links after them, so their `@path`s go from the words.
  const { words } = botItemCommentFiles(
    stripSentImagePromptMarkers(entry.beside ?? shape.body, images.length)
  )
  const { files } = botItemCommentFiles(typeof event.data.text === 'string' ? event.data.text : '')
  const attachments =
    images.length || files.length || localFileNames?.length ? (
      <BotItemAttachments
        images={images}
        paths={files}
        localPreviews={localPreviews}
        localFileNames={localFileNames}
      />
    ) : null
  const besideQuestion = waiting && total === 1 && !done
  const name = botItemActorName(event, item, t, bot, useContext(BotItemDirectory))
  const fullTime = useNativeChatMessageTimeLabel(event.at)
  const jump =
    'rounded-sm outline-none hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring/50'
  const ownerAction = waiting ? resolveBotItemOwnerActionFromEventData(event.data) : null
  const ownerActionIntent = ownerAction?.intent ?? null
  // A delivery keeps its revision beside its author, waiting or decided: the Activity's revision trail.
  const deliveryMark =
    event.actor.kind === 'bot' && botItemIsDelivery(event.data)
      ? botItemDeliveryRevisionMarkOf(event.data)
      : null
  const replying =
    event.actor.kind === 'owner' &&
    ((replyTo !== undefined && replyTo !== null) || typeof event.data.answers === 'string')
  const needsAnswer =
    waiting &&
    !(total > 0 && answeredCount === total && !quickReplies?.failed?.get(event.id)?.some(Boolean))
  const tone = needsAnswer
    ? ownerActionIntent !== null && !done
      ? 'owner-action'
      : 'needs-you'
    : isViewerOwnerActor(bot, event.actor)
      ? 'owner'
      : 'bot'
  return (
    <BotItemActivityCard
      ref={article}
      avatar={<BotItemActorAvatar bot={bot} actor={botItemCommentActor(event)} name={name} />}
      name={name}
      at={event.at}
      className={
        replying
          ? 'bg-[#f1f1f1] text-[13px] leading-5 shadow-none dark:bg-[#303030] dark:shadow-none'
          : undefined
      }
      tag={
        needsAnswer ? (
          <>
            <NeedsYouTag intent={ownerActionIntent} delivery={ownerAction?.delivery === true} />
            {deliveryMark ? <BotItemDeliveryMark revision={deliveryMark} /> : null}
            <BotItemReplacesNote data={event.data} />
          </>
        ) : deliveryMark ? (
          <>
            <BotItemDeliveryMark revision={deliveryMark} />
            <BotItemReplacesNote data={event.data} />
          </>
        ) : null
      }
      tone={tone}
      {...{ [BOT_ITEM_COMMENT_ATTRIBUTE]: event.id }}
      tabIndex={-1}
      role="article"
      aria-label={t('bots.items.activity.commentLabel', '{{name}}, {{time}}', {
        name,
        time: fullTime ?? ''
      })}
    >
      {replyTo ? (
        <button
          type="button"
          className={cn(
            'mb-0.5 flex max-w-full min-w-0 items-center gap-1 text-xs text-muted-foreground',
            jump
          )}
          aria-label={t(
            'bots.items.activity.replyingTo',
            'Replying to: {{question}}. Go to the question',
            {
              question: sliceAtCodeUnitLimit(replyTo.text, 80)
            }
          )}
          disabled={!onJump}
          onClick={() => onJump?.(replyTo.eventId)}
        >
          <CornerDownRight className="size-3 shrink-0" />
          <span className="min-w-0 truncate">{replyTo.text}</span>
        </button>
      ) : null}
      {folded ? (
        <button
          type="button"
          aria-expanded={false}
          title={total === 1 ? `${shape.decisions[0]!.question}: ${lineWords[0]}` : undefined}
          className="group/fold -mx-1 flex w-[calc(100%+var(--spacing)*2)] min-w-0 items-center gap-1 rounded-sm px-1 text-left text-[13px] leading-5 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
          ref={summary}
          onClick={() => {
            setUnfolded(true)
            // The summary goes; focus stays in the pane, on the card it opened.
            article.current?.focus({ preventScroll: true })
          }}
        >
          {total === 1 ? (
            <>
              <span className="shrink-0">{t('bots.items.ask.answered', 'Answered')}</span>
              <span className="min-w-0 truncate font-medium text-foreground">
                {botItemQuestionLine(shape.decisions[0]!.question)}
              </span>
            </>
          ) : (
            <span className="min-w-0 truncate">
              {t('bots.items.ask.answeredCount', '{{count}} of {{total}} answered', {
                count: answeredCount,
                total
              })}
            </span>
          )}
          <ChevronRight className="size-3.5 shrink-0 opacity-0 group-hover/fold:opacity-100 group-focus-visible/fold:opacity-100" />
        </button>
      ) : null}
      <div ref={body} className={folded ? 'hidden' : undefined}>
        {ownerActionIntent === 'decision' && total > 0 && !done ? (
          <BotItemDecisionDetails
            key={event.id}
            context={words}
            description={item.description}
            descriptionChanged={descriptionChanged}
          />
        ) : words.trim() ? (
          total === 0 && !waiting && !latest ? (
            <BotItemClampedText text={words} clampClassName="max-h-[57px]" variant="underlined" />
          ) : (
            <BotItemMarkdown
              text={words}
              // On the card's edge: list markers stay inside it.
              className={
                rows
                  ? 'text-muted-foreground [&_*]:text-muted-foreground [&_ol]:pl-4 [&_ul]:pl-4'
                  : undefined
              }
            />
          )
        ) : null}
        {besideQuestion ? null : attachments}
        {shape.decisions.length > 0 ? (
          <BotItemQuestionLines
            bot={bot}
            attachments={besideQuestion ? attachments : null}
            shape={shape}
            askId={event.id}
            heldScope={botItemHeldAnswersScope(bot, item.uid, event.id)}
            waiting={waiting}
            answers={entry.answers}
            byOrder={entry.byOrder}
            ended={entry.ended}
            onShowLive={
              onJump && liveAskId && liveAskId !== event.id ? () => onJump(liveAskId) : undefined
            }
            actions={quickReplies}
          />
        ) : waiting && quickReplies?.dismiss ? (
          // An ask with no question of its own: the reply box answers it.
          <div className="mt-1.5 flex justify-end">
            <BotItemDismissButton onDismiss={quickReplies.dismiss} />
          </div>
        ) : quickReplies?.requestChanges && botItemQuietDeliveryId(item) === event.id ? (
          <div className="mt-1.5 flex justify-end">
            <BotItemRequestChangesButton onRequestChanges={quickReplies.requestChanges} />
          </div>
        ) : null}
        {failed ? (
          <div className="mt-1.5 flex items-center gap-2 text-xs text-muted-foreground">
            <span>{t('bots.items.activity.notSent', 'Not sent.')}</span>
            <button
              type="button"
              className="font-medium text-foreground hover:underline"
              onClick={failed.retry}
            >
              {t('bots.items.activity.retry', 'Retry')}
            </button>
            <button type="button" className="hover:underline" onClick={failed.discard}>
              {t('bots.items.activity.discard', 'Discard')}
            </button>
          </div>
        ) : null}
      </div>
    </BotItemActivityCard>
  )
}
