import { useIntlLocale } from '@/i18n/use-translate'
import { AvatarMosaic } from '../bots/BotGroupMosaic'
import type { DelegationParticipantDisplay } from './InlineDelegationBlock'
import { DelegationParticipantAvatar } from './InlineDelegationSlots'

/** Who a delegation is between, before its row's status glyph, in the place of the one face of a bot
 *  item's row: one face alone, several stitched into one square as a group's picture is, so every
 *  row's status and number start in the same column. */
export function DelegationItemFaces({
  participants
}: {
  participants: readonly DelegationParticipantDisplay[]
}): React.JSX.Element {
  const intlLocale = useIntlLocale()
  const keyOf = ({ kind, id }: DelegationParticipantDisplay): string => `${kind}:${id}`
  const faces = participants.filter(
    (participant, index) =>
      participants.findIndex((other) => keyOf(other) === keyOf(participant)) === index
  )
  const only = faces.length === 1 ? faces[0] : undefined
  const names = new Intl.ListFormat(intlLocale, { type: 'conjunction' }).format(
    faces.map(({ name }) => name)
  )
  return (
    <span
      className="flex h-5 shrink-0 items-center"
      data-delegation-item-faces=""
      title={names || undefined}
    >
      {only ? (
        <span data-participant={only.id} className="flex">
          <DelegationParticipantAvatar participant={only} size="row" />
        </span>
      ) : faces.length > 1 ? (
        <AvatarMosaic
          className="size-4 p-px"
          tiles={faces.map((participant) => ({
            key: keyOf(participant),
            member: participant.id,
            face: <DelegationParticipantAvatar participant={participant} size="cell" />
          }))}
        />
      ) : null}
    </span>
  )
}
