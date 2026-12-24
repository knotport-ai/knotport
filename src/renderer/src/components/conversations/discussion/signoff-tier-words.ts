// The names of the three sign-off tiers, and what each asks of the owner.
import type { Translate } from '@/i18n/use-translate'
import {
  DISCUSSION_SIGNOFF_TIERS,
  type DiscussionSignoffTier
} from '../../../../../shared/conversations/discussion-signoff-policy'

export function signoffTierName(tier: DiscussionSignoffTier, t: Translate): string {
  switch (tier) {
    case 'ask_every_time':
      return t('people.discussion.signoff.askEveryTime', 'Ask every time')
    case 'ask_on_key_actions':
      return t('people.discussion.signoff.askOnKeyActions', 'Ask on key actions')
    case 'full_access':
      return t('people.discussion.signoff.fullAccess', 'Full access')
  }
}

export function signoffFullAccessNote(t: Translate): string {
  return t(
    'people.discussion.signoff.fullAccessDetail',
    "Approves every final draft for you. It doesn't change what this Bot may do on your computer."
  )
}

export function signoffTierChoices(
  t: Translate
): { tier: DiscussionSignoffTier; name: string; detail: string }[] {
  const detail: Record<DiscussionSignoffTier, string> = {
    ask_every_time: t(
      'people.discussion.signoff.askEveryTimeDetail',
      'You approve every final draft.'
    ),
    ask_on_key_actions: t(
      'people.discussion.signoff.askOnKeyActionsDetail',
      'You approve drafts that pay, book, send or share something.'
    ),
    full_access: signoffFullAccessNote(t)
  }
  return DISCUSSION_SIGNOFF_TIERS.map((tier) => ({
    tier,
    name: signoffTierName(tier, t),
    detail: detail[tier]
  }))
}
