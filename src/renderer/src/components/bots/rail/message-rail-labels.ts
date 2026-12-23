import { useMemo } from 'react'
import { useTranslate } from '@/i18n/use-translate'

export type MessageRailKind = 'group' | 'direct'

export function useMessageRailLabels(kind: MessageRailKind): {
  rail: string
  openList: string
  filter: string
} {
  const t = useTranslate()
  return useMemo(
    () =>
      kind === 'group'
        ? {
            rail: t('bots.groups.rail.railLabel', 'Group messages'),
            openList: t('bots.groups.rail.openListLabel', 'Browse group messages'),
            filter: t('bots.groups.rail.filterPlaceholder', 'Filter group messages')
          }
        : {
            rail: t('people.chat.rail.railLabel', 'Chat messages'),
            openList: t('people.chat.rail.openListLabel', 'Browse messages'),
            filter: t('people.chat.rail.filterPlaceholder', 'Filter messages')
          },
    [kind, t]
  )
}
