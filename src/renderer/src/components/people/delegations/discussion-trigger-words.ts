// Why a message that mentions two people's bots has not started their discussion, in calm words.
import type { Translate } from '@/i18n/use-translate'
import type { DiscussionNotStartedReason } from '../../../../../shared/conversations/discussion-trigger'

export type DiscussionTriggerNames = {
  /** The sender's own bot. */
  bot: string
  peerBot: string
  peerOwner: string
}

export function discussionTriggerText(
  reason: DiscussionNotStartedReason | null,
  { bot, peerBot, peerOwner }: DiscussionTriggerNames,
  t: Translate
): string {
  switch (reason) {
    case 'PEER_BOT_OFFLINE':
      return t(
        'people.discussion.trigger.peerOffline',
        "{{owner}}'s {{bot}} is offline · Continues when it is back",
        { owner: peerOwner, bot: peerBot }
      )
    case 'INITIATOR_BOT_OFFLINE':
      return t(
        'people.discussion.trigger.ownOffline',
        '{{bot}} is offline · Continues when it is back',
        { bot }
      )
    case 'PRIVATE_MODE_UNSUPPORTED':
      return t(
        'people.discussion.trigger.privateMode',
        "Discussion not started · Private mode chats can't hold discussions yet"
      )
    case 'PEER_VERSION_UNSUPPORTED':
      return t(
        'people.discussion.trigger.peerVersion',
        "Discussion not started · {{owner}}'s Knotport is too old for discussions",
        { owner: peerOwner }
      )
    case 'INITIATOR_VERSION_UNSUPPORTED':
      return t(
        'people.discussion.trigger.ownVersion',
        'Discussion not started · Update Knotport on the computer that runs {{bot}}',
        { bot }
      )
    case 'PEER_BOT_UNAVAILABLE':
      return t(
        'people.discussion.trigger.peerUnavailable',
        "Discussion not started · {{owner}}'s {{bot}} isn't available here",
        { owner: peerOwner, bot: peerBot }
      )
    case 'INITIATOR_BOT_UNAVAILABLE':
      return t(
        'people.discussion.trigger.ownUnavailable',
        'Discussion not started · Add or unmute {{bot}} here first',
        { bot }
      )
    case 'DISCUSSION_ALREADY_OPEN':
      return t(
        'people.discussion.trigger.alreadyOpen',
        'Discussion not started · These Bots are already discussing'
      )
    case 'DISCUSSION_LIMIT':
      return t(
        'people.discussion.trigger.limit',
        'Discussion not started · Too many open discussions here'
      )
    case 'TOO_MANY_BOTS':
      return t(
        'people.discussion.trigger.tooMany',
        'Discussion not started · Discussions are between two Bots, so mention two'
      )
    case 'ATTACHMENTS_UNSUPPORTED':
      return t(
        'people.discussion.trigger.attachments',
        'Discussion not started · Send attachments separately'
      )
    case 'EMPTY_TOPIC':
      return t(
        'people.discussion.trigger.emptyTopic',
        'Discussion not started · Say what to discuss'
      )
    case 'INSIDE_THREAD':
      return t(
        'people.discussion.trigger.insideThread',
        'Discussion not started · Start discussions from the main chat'
      )
    case null:
      return t('people.discussion.trigger.unknown', 'Discussion not started')
  }
}
