import { useMemo, useState, type ReactNode } from 'react'
import { View } from 'react-native'
import { BOT_ITEM_GROUP_ROWS } from '../../../../src/shared/bots/bot-item-groups'
import type { BotItem } from '../../../../src/shared/bots/bot-items'
import {
  botItemWaitGroupName,
  botItemWaitOf,
  groupByBotItemWait,
  type BotItemWaitGroup
} from '../../../../src/shared/bots/bot-item-wait-reason'
import { shownRowCount } from '../../../../src/shared/list-overflow'
import {
  ListGroup,
  ListRow,
  LIST_LEADING_INSET,
  SectionHeader
} from '../../components/list/ListGroup'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'

export function MobileBotItemWaitingGroups({
  items,
  folded,
  renderItem
}: {
  items: readonly BotItem[]
  folded: boolean
  renderItem: (item: BotItem) => ReactNode
}) {
  const t = useMobileTranslation()
  const waitingGroups = useMemo(() => groupByBotItemWait(items, botItemWaitOf), [items])
  const [expandedWaiting, setExpandedWaiting] = useState<ReadonlySet<BotItemWaitGroup>>(new Set())
  return folded ? null : (
    <>
      {waitingGroups.map(({ group, rows }) => {
        const expanded = expandedWaiting.has(group)
        const cap = shownRowCount(rows.length, BOT_ITEM_GROUP_ROWS)
        return (
          <View key={group}>
            <SectionHeader title={botItemWaitGroupName(group, t)} count={rows.length} />
            <ListGroup separatorInset={LIST_LEADING_INSET}>
              {rows.slice(0, expanded ? rows.length : cap).map(renderItem)}
              {cap < rows.length ? (
                <ListRow
                  title={
                    expanded
                      ? t('bots.chats.showFewer', 'Show fewer')
                      : t('bots.items.group.showMore', 'Show {{count}} more', {
                          count: rows.length - cap
                        })
                  }
                  leading={<View />}
                  onPress={() =>
                    setExpandedWaiting((current) => {
                      const next = new Set(current)
                      if (!next.delete(group)) {
                        next.add(group)
                      }
                      return next
                    })
                  }
                />
              ) : null}
            </ListGroup>
          </View>
        )
      })}
    </>
  )
}
