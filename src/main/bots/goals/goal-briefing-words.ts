// What the one alert for a briefing says: for the proposals it was made with, or those still unanswered
// when it comes later.
import type { BriefingNews } from '../../attention/attention-alert'
import { botOwnerNoticeText } from '../bot-owner-notice-copy'

const TITLES = { morning: 'briefingMorning', afternoon: 'briefingAfternoon' } as const

export function briefingWords({
  briefing,
  proposals
}: Pick<BriefingNews, 'briefing' | 'proposals'>): { title: string; body: string } {
  const [first] = proposals
  const { title = '', botName = '' } = first ?? {}
  const others = proposals.length - 1
  return {
    title:
      briefing === 'urgent'
        ? botOwnerNoticeText('briefingUrgent', { bot: botName })
        : botOwnerNoticeText(TITLES[briefing], {}),
    body: others > 0 ? botOwnerNoticeText('briefingMore', { title, count: others }) : title
  }
}
