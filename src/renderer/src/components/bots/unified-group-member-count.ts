import type { Translate } from '@/i18n/use-translate'

export function formatUnifiedGroupMemberCount(
  t: Translate,
  peopleCount: number,
  botsCount: number
): string {
  const peopleText = t('bots.groups.peopleCount', '{{count}} people', {
    count: peopleCount,
    defaultValue_one: '{{count}} person'
  })
  const botsText = t('bots.groups.botsCount', '{{count}} bots', {
    count: botsCount,
    defaultValue_one: '{{count}} bot'
  })
  if (peopleCount > 0 && botsCount > 0) {
    return `${peopleText} · ${botsText}`
  }
  return botsCount > 0 ? botsText : peopleText
}
