// The picture a shared bot's review shows, as the new bot will look when it is made.
import { botInitial } from '../../../../src/shared/bots/bot-avatar-fallback'
import type { MobileBotAvatarSource } from '../host-bot-row-facts'
import type { PhoneShareReview } from './bot-share-receive-operations'

/** The shared image, else the bot's first letter: its face is drawn once it is made. */
export function reviewAvatar(review: {
  avatarDataUrl: PhoneShareReview['avatarDataUrl']
  bot: Pick<PhoneShareReview['bot'], 'name'>
}): MobileBotAvatarSource {
  return review.avatarDataUrl
    ? { kind: 'image', uri: review.avatarDataUrl }
    : { kind: 'text', text: botInitial(review.bot.name) }
}
