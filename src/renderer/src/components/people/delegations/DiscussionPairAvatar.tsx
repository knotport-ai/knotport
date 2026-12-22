// A discussion's two bots as one picture, in the place and shape of a message sender's own.
import { cn } from '@/lib/class-names'
import type { DelegationParticipantDisplay } from '../../conversations/InlineDelegationBlock'
import { DelegationParticipantAvatar } from '../../conversations/InlineDelegationSlots'

/** One rounded square, split down the middle: each half is the centre of that bot's message avatar. */
export function DiscussionPairAvatar({
  sender,
  receiver,
  size = 'message'
}: {
  sender: DelegationParticipantDisplay
  receiver: DelegationParticipantDisplay
  /** `item` is the size of an avatar in an open item. */
  size?: 'message' | 'item'
}): React.JSX.Element {
  return (
    <span
      aria-hidden
      data-discussion-pair-avatar=""
      className={cn(
        'grid shrink-0 grid-cols-2 gap-px overflow-hidden rounded-[17%]',
        size === 'item' ? 'size-5' : 'size-6'
      )}
    >
      {[sender, receiver].map((participant) => (
        <span
          key={participant.id}
          data-discussion-pair-half={participant.id}
          // The Chief of Staff's drawn face sits left of centre, so its half moves to keep both eyes.
          className="flex min-w-0 justify-center overflow-hidden [&>[data-tomorrow-avatar]]:translate-x-[3px]"
        >
          <DelegationParticipantAvatar participant={participant} size={size} />
        </span>
      ))}
    </span>
  )
}
