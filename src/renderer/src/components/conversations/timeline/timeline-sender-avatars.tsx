import type { ReactNode } from 'react'
import type { Bot } from '../../../../../shared/bot-types'
import { botInitial } from '../../../../../shared/bots/bot-avatar-fallback'
import type { GroupBotMemberView } from '../../../../../shared/conversations/chat-view'
import { BotAvatar, BotAvatarTile } from '../../bots/BotAvatar'
import { groupBotAvatarSrc, groupBotFaceSrc } from '../../bots/BotGroupMosaic'
import { botFaceSrc } from '../../bots/bot-avatar-image'
import type { TimelineItem } from '../../native-chat/viewport/timeline/timeline-item'
import { PersonAvatar } from '../../people/PersonAvatar'
import type { PersonFace } from '../../people/people-view-model'
import { botSenderKey, personSenderKey } from './conversation-timeline-items'

const FACE_CLASS = 'size-4.5 text-3xs'

/** The picture of everyone the timeline names, by `senderKey`. */
export function timelineSenderAvatars(
  items: readonly TimelineItem[],
  {
    people,
    localBots,
    botMembers = []
  }: {
    people: readonly { id: string; face: PersonFace }[]
    localBots: readonly Bot[]
    botMembers?: readonly GroupBotMemberView[]
  }
): Map<string, ReactNode> {
  const known = new Map<string, (name: string) => ReactNode>()
  for (const person of people) {
    known.set(personSenderKey(person.id), (name) => (
      <PersonAvatar face={person.face} name={name} className={FACE_CLASS} />
    ))
  }
  for (const member of botMembers) {
    known.set(botSenderKey(member.botId), (name) => (
      <BotAvatarTile
        src={groupBotAvatarSrc(member)}
        fallbackSrc={groupBotFaceSrc(member)}
        fallback={botInitial(name)}
        className={FACE_CLASS}
      />
    ))
  }
  for (const bot of localBots) {
    known.set(botSenderKey(bot.id), () => <BotAvatar bot={bot} className={FACE_CLASS} />)
  }
  const avatars = new Map<string, ReactNode>()
  for (const { senderKey, senderName } of items) {
    if (!avatars.has(senderKey)) {
      const draw = known.get(senderKey)
      avatars.set(
        senderKey,
        draw ? (
          draw(senderName)
        ) : senderKey.startsWith('bot:') ? (
          <BotAvatarTile
            src={botFaceSrc(senderKey.slice('bot:'.length))}
            fallback={botInitial(senderName)}
            className={FACE_CLASS}
          />
        ) : (
          <PersonAvatar
            face={{ kind: 'generated', seed: senderKey.slice('member:'.length) }}
            name={senderName}
            className={FACE_CLASS}
          />
        )
      )
    }
  }
  return avatars
}
