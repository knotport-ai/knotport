// A discussion's two bots as one picture, in the place and shape of a message sender's own.
import { AvatarMosaic } from '../../bots/BotGroupMosaic'
import type { DelegationParticipantDisplay } from '../../conversations/InlineDelegationBlock'
import { DelegationParticipantAvatar } from '../../conversations/InlineDelegationSlots'

/** The two as every pair is drawn (`AvatarMosaic`): one rounded square split down the middle, each
 *  half the centre of that bot's face. */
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
    <AvatarMosaic
      testId="discussion-pair-avatar"
      className={size === 'item' ? 'size-5' : 'size-6'}
      tiles={[sender, receiver].map((participant) => ({
        key: `${participant.kind}:${participant.id}`,
        member: participant.id,
        face: <DelegationParticipantAvatar participant={participant} size="cell" />
      }))}
    />
  )
}
