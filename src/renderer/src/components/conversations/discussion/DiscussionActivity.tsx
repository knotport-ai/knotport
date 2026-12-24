// Who did what in a discussion, one quiet line each, with the words people added to it.
import { useTranslate } from '@/i18n/use-translate'
import { BotItemClampedText } from '../../bots/items/BotItemClampedText'
import { BOT_ITEM_ACTOR } from '../../bots/items/BotItemEventCard'
import { NativeChatMessageTimestamp } from '../../native-chat/messages/rows/NativeChatMessageTimestamp'
import { DiscussionPairAvatar } from '../../people/delegations/DiscussionPairAvatar'
import type { ParticipantOf } from '../delegation-participants'
import type { DelegationParticipantDisplay } from '../InlineDelegationBlock'
import { DelegationParticipantAvatar } from '../InlineDelegationSlots'
import type { DiscussionActivityEntry } from './discussion-activity'
import { DiscussionSection } from './DiscussionSection'

export function DiscussionActivity({
  entries,
  pair,
  participantOf
}: {
  entries: readonly DiscussionActivityEntry[]
  pair: { sender: DelegationParticipantDisplay; receiver: DelegationParticipantDisplay } | null
  participantOf: ParticipantOf
}): React.JSX.Element | null {
  const t = useTranslate()
  if (entries.length === 0) {
    return null
  }
  return (
    <DiscussionSection title={t('bots.items.view.activity', 'Activity')}>
      <ol className="m-0 flex list-none flex-col gap-2 p-0">
        {entries.map((entry) => {
          const actor = entry.actor ? participantOf(entry.actor) : null
          return (
            <li
              key={entry.key}
              data-discussion-activity={entry.kind}
              className="flex min-w-0 items-start gap-2 text-xs leading-[18px] text-muted-foreground"
            >
              <span className="flex h-5 w-5 shrink-0 items-center justify-center">
                {actor ? (
                  <DelegationParticipantAvatar participant={actor} size="item" />
                ) : pair ? (
                  <DiscussionPairAvatar {...pair} size="item" />
                ) : null}
              </span>
              <div className="min-w-0 flex-1 pt-px [overflow-wrap:anywhere]">
                {actor ? (
                  <>
                    <b className={BOT_ITEM_ACTOR}>{actor.name}</b> {entry.words}
                  </>
                ) : (
                  entry.words
                )}
                {entry.text ? (
                  <div className="pt-0.5 text-[13px] text-foreground">
                    <BotItemClampedText
                      text={entry.text}
                      clampClassName="max-h-[108px]"
                      variant="underlined"
                    />
                  </div>
                ) : null}
              </div>
              {entry.at > 0 ? (
                <NativeChatMessageTimestamp
                  timestamp={entry.at}
                  className="shrink-0 pt-px text-2xs leading-[18px] text-muted-foreground"
                />
              ) : null}
            </li>
          )
        })}
      </ol>
    </DiscussionSection>
  )
}
