// The rounds the two bots have had, each a line until it is opened; the newest one starts open.
import { useId, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { DiscussionFinalDraftView } from '../../../../../shared/conversations/discussion-records'
import type {
  DiscussionTimelineRound,
  DiscussionTimelineTurn
} from '../../../../../shared/conversations/discussion-timeline'
import { NativeChatAgentMessageBody } from '../../native-chat/messages/rows/NativeChatAgentMessageBody'
import { NativeChatMessageTimestamp } from '../../native-chat/messages/rows/NativeChatMessageTimestamp'
import { bot, person } from '../delegation-item-chain-step'
import type { ParticipantOf } from '../delegation-participants'
import { DelegationParticipantAvatar } from '../InlineDelegationSlots'
import { DiscussionSection } from './DiscussionSection'

export function DiscussionRounds({
  rounds,
  roundText,
  draft,
  participantOf
}: {
  rounds: readonly DiscussionTimelineRound[]
  /** Where the discussion is, such as "Round 2 of 6"; null once it is over. */
  roundText: string | null
  draft: DiscussionFinalDraftView | null
  participantOf: ParticipantOf
}): React.JSX.Element | null {
  const t = useTranslate()
  const [toggled, setToggled] = useState<ReadonlyMap<number, boolean>>(new Map())
  const latest = rounds.at(-1)?.index
  if (rounds.length === 0) {
    return null
  }
  return (
    <DiscussionSection
      title={t('people.discussion.rounds', 'Rounds')}
      detail={
        roundText ??
        (rounds.length === 1
          ? t('people.discussion.oneRound', '1 round')
          : t('people.discussion.roundCount', '{{count}} rounds', { count: rounds.length }))
      }
    >
      <ol className="m-0 -mx-1.5 flex list-none flex-col gap-0.5 p-0">
        {rounds.map((round) => {
          // With a draft to read, the turns that led to it stay folded.
          const open = toggled.get(round.index) ?? (round.index === latest && !draft)
          return (
            <RoundRow
              key={round.index}
              round={round}
              open={open}
              draft={draft}
              participantOf={participantOf}
              onToggle={() => setToggled((last) => new Map(last).set(round.index, !open))}
            />
          )
        })}
      </ol>
    </DiscussionSection>
  )
}

function RoundRow({
  round,
  open,
  draft,
  participantOf,
  onToggle
}: {
  round: DiscussionTimelineRound
  open: boolean
  draft: DiscussionFinalDraftView | null
  participantOf: ParticipantOf
  onToggle: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const id = useId()
  const summary = round.summary
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n')
  return (
    <li data-discussion-round={round.index}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={onToggle}
        className="flex w-full min-w-0 cursor-pointer items-start gap-1.5 rounded-md px-1.5 py-1 text-left text-xs leading-[18px] outline-none hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        <ChevronRight
          aria-hidden
          className={cn(
            'mt-[3px] size-3 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transition-none',
            open && 'rotate-90'
          )}
        />
        <span className="shrink-0 font-medium tabular-nums text-foreground">
          {t('people.discussion.roundNumber', 'Round {{round}}', { round: round.index })}
        </span>
        {!open && summary ? (
          <span className="line-clamp-4 min-w-0 flex-1 whitespace-pre-line break-words text-muted-foreground">
            {summary}
          </span>
        ) : null}
      </button>
      {open ? (
        <ol id={id} className="m-0 flex list-none flex-col gap-3.5 px-1.5 pt-1.5 pb-2.5">
          {round.turns.map((turn) => (
            <TurnRow key={turn.index} turn={turn} draft={draft} participantOf={participantOf} />
          ))}
        </ol>
      ) : null}
    </li>
  )
}

function TurnRow({
  turn,
  draft,
  participantOf
}: {
  turn: DiscussionTimelineTurn
  draft: DiscussionFinalDraftView | null
  participantOf: ParticipantOf
}): React.JSX.Element {
  const t = useTranslate()
  const { speaker } = turn
  const speakerView = participantOf(
    speaker.kind === 'bot' && speaker.botId ? bot(speaker.botId) : person(speaker.accountId ?? '')
  )
  const at = Date.parse(turn.createdAt)
  // The draft is read in its own place; saying it twice would leave two texts to compare.
  const isDraft = draft !== null && turn.body.trim() === draft.text
  return (
    <li data-discussion-turn={turn.index} data-turn-speaker={speaker.kind} className="flex gap-2">
      <span className="mt-px shrink-0">
        {speakerView ? <DelegationParticipantAvatar participant={speakerView} size="item" /> : null}
      </span>
      <div className="min-w-0 flex-1 text-[13px] leading-[19px] text-foreground">
        <div className="mb-0.5 flex min-w-0 items-baseline gap-1.5 text-xs">
          <span className="min-w-0 truncate font-medium">{speakerView?.name ?? ''}</span>
          {Number.isFinite(at) ? (
            <NativeChatMessageTimestamp
              timestamp={at}
              className="shrink-0 text-2xs text-muted-foreground"
            />
          ) : null}
        </div>
        {turn.deleted ? (
          <p className="m-0 text-muted-foreground">
            {t('people.discussion.turnDeleted', 'This turn was deleted.')}
          </p>
        ) : isDraft ? (
          <p className="m-0 text-muted-foreground">
            {t('people.discussion.turnProposed', 'Proposed the final draft.')}
          </p>
        ) : (
          <NativeChatAgentMessageBody content={turn.body} />
        )}
        {turn.blockedBy.length > 0 ? (
          <p data-turn-blocked="" className="m-0 pt-1 text-xs text-muted-foreground">
            {t(
              'people.discussion.turnBlocked',
              'Could not finish here: a question was still open.'
            )}
          </p>
        ) : null}
      </div>
    </li>
  )
}
