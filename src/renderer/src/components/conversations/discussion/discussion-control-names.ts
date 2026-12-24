// The names of a discussion's secondary actions, and which of them its menu offers.
import type { Translate } from '@/i18n/use-translate'
import type { DiscussionAction } from '../../../../../shared/conversations/discussion-timeline'
import type { DiscussionControl } from './use-discussion-decisions'

const MENU_ORDER: readonly DiscussionControl[] = [
  'pause',
  'continue',
  'extend',
  'take_over',
  'hand_back',
  'decline',
  'stop'
]

/** Continue and Hand back have a button of their own while they are the way forward. */
export function moreDiscussionControls(
  actions: readonly DiscussionAction[],
  shown: readonly DiscussionControl[] = []
): DiscussionControl[] {
  return MENU_ORDER.filter((control) => actions.includes(control) && !shown.includes(control))
}

export function discussionControlName(control: DiscussionControl, t: Translate): string {
  switch (control) {
    case 'pause':
      return t('people.discussion.pause', 'Pause')
    case 'continue':
      return t('people.discussion.continue', 'Continue')
    case 'extend':
      return t('people.discussion.extend', 'Add more rounds')
    case 'take_over':
      return t('people.discussion.takeOver', 'Take over')
    case 'hand_back':
      return t('people.discussion.handBack', 'Hand back')
    case 'decline':
      return t('people.discussion.decline', 'Decline')
    case 'stop':
      return t('people.discussion.stop', 'Stop')
  }
}
