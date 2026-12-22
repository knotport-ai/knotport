// One step of a delegation's activity, in the shapes an item's Activity has: a card for what someone
// wrote, a quiet row for what they did, and a row with no time for whom it waits for.
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { BotItemActivityCard } from '../bots/items/BotItemActivityCard'
import { BotItemClampedText } from '../bots/items/BotItemClampedText'
import { BOT_ITEM_ACTOR } from '../bots/items/BotItemEventCard'
import { BotItemStatusGlyph } from '../bots/items/BotItemStatusGlyph'
import { NativeChatMessageTimestamp } from '../native-chat/messages/rows/NativeChatMessageTimestamp'
import type { ChainStep } from './delegation-item-chain-step'

type StepWords = {
  step: ChainStep
  /** Whom it was asked of, opened with or passed to. */
  target: string
  /** How the discussion ended or stands, for a step nobody took. */
  status: string
  question: boolean
  t: Translate
}

/** What the actor did, after their name. */
function stepWords({ step, target, status, question, t }: StepWords): string {
  switch (step.kind) {
    case 'asked':
      return question
        ? t('conversations.item.step.asked', 'asked {{name}}', { name: target })
        : t('conversations.item.step.handedOff', 'handed this to {{name}}', { name: target })
    case 'accepted':
      return t('conversations.item.step.accepted', 'accepted')
    case 'askedBack':
      return t('conversations.item.step.askedBack', 'asked back')
    case 'answered':
      return t('conversations.item.step.answered', 'answered')
    case 'completed':
      return t('conversations.item.step.completed', 'finished this')
    case 'declined':
      return t('conversations.item.step.declined', 'declined')
    case 'passed':
      return t('conversations.item.step.passed', 'passed this to {{name}}', { name: target })
    case 'failed':
      return t('conversations.item.step.failed', "couldn't finish")
    case 'withdrawn':
      return t('conversations.item.step.withdrawn', 'withdrew this')
    case 'opened':
      return t('conversations.item.step.opened', 'opened a discussion with {{name}}', {
        name: target
      })
    case 'turn':
      return t('conversations.item.step.turn', 'wrote turn {{turn}}', { turn: step.turn })
    case 'proposed':
      return t('conversations.item.step.proposed', 'proposed an agreement')
    case 'steered':
      return t('conversations.item.step.steered', 'steered the discussion')
    case 'commented':
      return t('conversations.item.step.commented', 'commented')
    case 'paused':
      return t('conversations.item.step.paused', 'paused the discussion')
    case 'resumed':
      return t('conversations.item.step.resumed', 'continued the discussion')
    case 'extended':
      return t('conversations.item.step.extended', 'added more turns')
    case 'approved':
      return t('conversations.item.step.approved', 'approved')
    case 'ended':
      return t('conversations.item.step.ended', 'ended the discussion')
    case 'reported':
      return t('conversations.item.step.reported', 'told the chat')
    case 'nextTurn':
      return t('conversations.item.step.nextTurn', 'writes the next turn')
    case 'working':
      return t('conversations.item.step.working', 'is working on it')
    case 'settled':
    case 'awaitsApproval':
    case 'awaitsRestart':
    case 'awaitsAnswer':
    case 'awaitsStart':
      return status
  }
}

/** Whom it waits for, or null for a step that is not a wait. */
function waitWords(kind: ChainStep['kind'], name: string, viewer: boolean, t: Translate) {
  switch (kind) {
    case 'awaitsApproval':
      return viewer
        ? t('people.discussion.status.waitingForYourApproval', 'Waiting for your approval')
        : t('people.discussion.status.waitingForApproval', 'Waiting for {{name}} to approve', {
            name
          })
    case 'awaitsRestart':
      return viewer
        ? t('conversations.item.step.awaitsYourRestart', 'Waiting for you to continue it')
        : t('conversations.item.step.awaitsRestart', 'Waiting for {{name}} to continue it', {
            name
          })
    case 'awaitsAnswer':
      return viewer
        ? t('conversations.item.step.awaitsYourAnswer', 'Waiting for your answer')
        : t('conversations.item.step.awaitsAnswer', 'Waiting for {{name}} to answer', { name })
    case 'awaitsStart':
      return viewer
        ? t('conversations.item.step.awaitsYou', 'Waiting for you')
        : t('conversations.item.step.awaits', 'Waiting for {{name}}', { name })
    case 'asked':
    case 'accepted':
    case 'askedBack':
    case 'answered':
    case 'completed':
    case 'declined':
    case 'passed':
    case 'failed':
    case 'withdrawn':
    case 'opened':
    case 'turn':
    case 'proposed':
    case 'steered':
    case 'commented':
    case 'paused':
    case 'resumed':
    case 'extended':
    case 'approved':
    case 'ended':
    case 'settled':
    case 'reported':
    case 'nextTurn':
    case 'working':
      return null
  }
}

/** What the service did by itself, in a sentence that names no one. */
function serviceWords({ step, status, t }: StepWords): string {
  if (step.kind !== 'paused') {
    return status
  }
  return step.reason === 'budget'
    ? t('conversations.item.step.pausedBudget', 'Paused: out of turns')
    : step.reason === 'stalled'
      ? t('conversations.item.step.pausedStalled', 'Paused: the next Bot was unavailable')
      : t('people.discussion.status.paused', 'Paused')
}

export function DelegationItemStep({
  step,
  avatar,
  name,
  target,
  status,
  question,
  viewerIsActor
}: {
  step: ChainStep
  /** The actor's own picture, or the pair's for the discussion itself. */
  avatar: React.ReactNode
  /** Null where no one person or bot acted. */
  name: string | null
  target: string
  status: string
  question: boolean
  viewerIsActor: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const words = { step, target, status, question, t }
  const wait = name === null ? null : waitWords(step.kind, name, viewerIsActor, t)
  const heading =
    name === null ? (
      serviceWords(words)
    ) : wait !== null ? (
      wait
    ) : (
      <>
        <b className={BOT_ITEM_ACTOR}>{name}</b> {stepWords(words)}
      </>
    )
  const attributes = { 'data-chain-step': step.kind, role: 'listitem' }
  if (step.text && step.at !== null) {
    return (
      <BotItemActivityCard
        {...attributes}
        avatar={avatar}
        name={name ?? ''}
        heading={heading}
        at={step.at}
        tone={step.actor.kind === 'person' ? 'owner' : 'bot'}
      >
        <BotItemClampedText text={step.text} clampClassName="max-h-[108px]" variant="underlined" />
      </BotItemActivityCard>
    )
  }
  return (
    <div
      {...attributes}
      className="group/event relative flex min-w-0 items-start gap-x-2 rounded-md px-3 py-1 text-xs leading-[18px] text-muted-foreground hover:bg-foreground/[0.04]"
    >
      <span className="flex h-5 w-5 shrink-0 items-center justify-center bg-[var(--bot-item-surface,var(--sidebar))] group-hover/event:bg-transparent">
        {avatar}
      </span>
      <span className="min-w-0 flex-1 pt-px [overflow-wrap:anywhere]">{heading}</span>
      {step.at === null ? (
        <span className="flex h-5 shrink-0 items-center">
          <BotItemStatusGlyph
            status={
              step.kind === 'nextTurn' || step.kind === 'working'
                ? 'working'
                : viewerIsActor
                  ? 'needs_you'
                  : 'waiting'
            }
          />
        </span>
      ) : (
        <NativeChatMessageTimestamp
          timestamp={step.at}
          className="shrink-0 pt-px text-2xs leading-[18px] text-muted-foreground"
        />
      )}
    </div>
  )
}
