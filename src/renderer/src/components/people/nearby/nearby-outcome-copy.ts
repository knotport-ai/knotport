// How a nearby request ended, in words for the viewer: who ended it is relative to them.
import type { Translate } from '@/i18n/use-translate'
import type { NearbyLaneView } from './nearby-view-model'

export type OutcomeCopy = { title: string; detail: string; tone: 'success' | 'warning' | 'neutral' }

export function outcomeCopy(lane: NearbyLaneView, t: Translate): OutcomeCopy {
  const name = lane.person.name
  const byMe = lane.endedBy === 'self'
  switch (lane.status) {
    case 'accepted':
      return {
        title: t('people.nearby.outcome.acceptedTitle', 'You’re now contacts'),
        detail: t('people.nearby.outcome.acceptedDetail', '{{name}} is now in People.', { name }),
        tone: 'success'
      }
    case 'mismatch':
      return {
        title: t('people.nearby.outcome.mismatchTitle', 'Codes didn’t match'),
        detail: t(
          'people.nearby.outcome.mismatchDetail',
          'Neither of you was added. Someone else on this network may have answered, so try again only when you can see each other’s screens.'
        ),
        tone: 'warning'
      }
    case 'expired':
      return {
        title: t('people.nearby.outcome.expiredTitle', 'Request expired'),
        detail: t(
          'people.nearby.outcome.expiredDetail',
          'Neither of you was added. Turn on visibility and send a new request.'
        ),
        tone: 'neutral'
      }
    case 'declined':
      return byMe
        ? {
            title: t('people.nearby.outcome.declinedByMeTitle', 'Request declined'),
            detail: t('people.nearby.outcome.notAdded', '{{name}} wasn’t added.', { name }),
            tone: 'neutral'
          }
        : {
            title: t('people.nearby.outcome.declinedTitle', '{{name}} declined', { name }),
            detail: t('people.nearby.outcome.youNotAdded', 'You weren’t added as contacts.'),
            tone: 'neutral'
          }
    case 'compare':
    case 'waiting-peer':
    case 'waiting-connection':
      return {
        title: t('people.nearby.outcome.closedTitle', 'Request closed'),
        detail: t(
          'people.nearby.outcome.closedDetail',
          'You can start a new request from Add a person.'
        ),
        tone: 'neutral'
      }
    case 'cancelled':
      return byMe
        ? {
            title: t('people.nearby.outcome.cancelledByMeTitle', 'Request cancelled'),
            detail: t('people.nearby.outcome.notAdded', '{{name}} wasn’t added.', { name }),
            tone: 'neutral'
          }
        : {
            title: t('people.nearby.outcome.cancelledTitle', '{{name}} cancelled the request', {
              name
            }),
            detail: t('people.nearby.outcome.youNotAdded', 'You weren’t added as contacts.'),
            tone: 'neutral'
          }
  }
}
