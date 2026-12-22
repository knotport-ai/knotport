// A discussion's two bots as one picture, in the place and shape of a message sender's own.
import type { DelegationParticipantDisplay } from '../../conversations/InlineDelegationBlock'
import { DelegationParticipantAvatar } from '../../conversations/InlineDelegationSlots'

/** One rounded square, split down the middle: each half is the centre of that bot's message avatar. */
export function DiscussionPairAvatar({
  sender,
  receiver
}: {
  sender: DelegationParticipantDisplay
  receiver: DelegationParticipantDisplay
}): React.JSX.Element {
  return (
    <span
      aria-hidden
      data-discussion-pair-avatar=""
      className="grid size-6 shrink-0 grid-cols-2 gap-px overflow-hidden rounded-[17%]"
    >
      {[sender, receiver].map((participant) => (
        <span
          key={participant.id}
          data-discussion-pair-half={participant.id}
          // The Chief of Staff's drawn face sits left of centre, so its half moves to keep both eyes.
          className="flex min-w-0 justify-center overflow-hidden [&>[data-tomorrow-avatar]]:translate-x-[3px]"
        >
          <DelegationParticipantAvatar participant={participant} size="message" />
        </span>
      ))}
    </span>
  )
}
