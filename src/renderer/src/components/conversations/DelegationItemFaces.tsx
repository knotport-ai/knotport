import type { DelegationParticipantDisplay } from './InlineDelegationBlock'
import { DelegationParticipantAvatar } from './InlineDelegationSlots'

/** Who a delegation is between, before its row's status glyph, like the bot of an item's row. */
export function DelegationItemFaces({
  participants
}: {
  participants: readonly DelegationParticipantDisplay[]
}): React.JSX.Element {
  return (
    <span className="flex h-5 shrink-0 items-center gap-0.5" data-delegation-item-faces="">
      {participants.map((participant) => (
        <span
          key={`${participant.kind}:${participant.id}`}
          title={participant.name}
          data-participant={participant.id}
          className="flex"
        >
          <DelegationParticipantAvatar participant={participant} size="row" />
        </span>
      ))}
    </span>
  )
}
