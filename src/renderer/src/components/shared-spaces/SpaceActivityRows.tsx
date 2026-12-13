import { useTranslate } from '@/i18n/use-translate'
import { CarriedBotAvatar } from '../bots/BotAvatar'
import { PersonAvatar } from '../people/PersonAvatar'
import type { CollaborationActivity } from './shared-spaces-model'
import { activitySentence, activityTime, type SpaceNames } from './shared-spaces-labels'
import { SpaceEmptyLine, SpaceRow } from './space-rows'

export function SpaceActivityRows({
  items,
  names,
  limit,
  emptyText
}: {
  items: readonly CollaborationActivity[]
  names: SpaceNames
  limit?: number
  emptyText: string
}): React.JSX.Element {
  const t = useTranslate()
  const shown = limit ? items.slice(0, limit) : items
  if (shown.length === 0) {
    return <SpaceEmptyLine>{emptyText}</SpaceEmptyLine>
  }
  return (
    <ol className="flex flex-col">
      {shown.map((item) => {
        const sentence = activitySentence(item, names, t)
        return (
          <li key={item.eventId}>
            <SpaceRow
              leading={
                item.actor.kind === 'bot' ? (
                  <CarriedBotAvatar name={sentence.actor} className="size-8" />
                ) : (
                  <PersonAvatar
                    className="size-8"
                    name={sentence.actor}
                    face={{ kind: 'generated', seed: item.actor.id }}
                  />
                )
              }
              title={
                <>
                  <span className="font-semibold">{sentence.actor}</span>{' '}
                  <span className="font-normal">{sentence.action}</span>
                </>
              }
              detail={sentence.detail}
              trailing={
                <time
                  dateTime={item.occurredAt}
                  className="text-settings-caption text-muted-foreground tabular-nums"
                >
                  {activityTime(item.occurredAt)}
                </time>
              }
            />
          </li>
        )
      })}
    </ol>
  )
}
