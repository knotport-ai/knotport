import { useTranslate } from '@/i18n/use-translate'
import type { BotItem } from '../../../../../shared/bots/bot-items'
import { BOT_ITEM_GROUP_ROWS } from '../../../../../shared/bots/bot-item-groups'
import {
  botItemWaitGroupName,
  type BotItemWaitGroup
} from '../../../../../shared/bots/bot-item-wait-reason'
import { visibleWithOverflow } from '../../../../../shared/list-overflow'
import { NeedsYouGroup } from '../BotNeedsYouGroup'
import { BotItemRowsWindow } from './BotItemRowsWindow'

const tall = (): boolean => true

export type WaitingGroups = readonly { group: BotItemWaitGroup; rows: BotItem[] }[]

export function BotItemWaitingGroups({
  groups,
  compact,
  placed,
  expanded,
  onToggle,
  ...windowProps
}: Pick<
  React.ComponentProps<typeof BotItemRowsWindow>,
  'viewport' | 'renderRow' | 'backUid' | 'onBackFocused' | 'disabled'
> & {
  groups: WaitingGroups
  compact: boolean
  placed: React.ComponentProps<typeof BotItemRowsWindow>['placed']
  expanded: ReadonlySet<BotItemWaitGroup>
  onToggle: (group: BotItemWaitGroup) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="flex flex-col gap-0.5">
      {groups.map(({ group, rows }) => {
        const label = botItemWaitGroupName(group, t)
        const open = expanded.has(group)
        const backUid = rows.some((item) => item.uid === windowProps.backUid)
          ? windowProps.backUid
          : null
        const cap = visibleWithOverflow(
          rows,
          BOT_ITEM_GROUP_ROWS,
          backUid ? (item) => item.uid === backUid : undefined
        )
        return (
          <NeedsYouGroup
            key={group}
            count={rows.length}
            hidden={cap.hiddenCount}
            compact={compact}
            itemStatus={compact}
            waiting={{ category: group, label, expanded: open, disabled: windowProps.disabled }}
            onShowMore={() => onToggle(group)}
          >
            <BotItemRowsWindow
              {...windowProps}
              backUid={backUid}
              items={open ? rows : cap.visible}
              placed={group === 'missing' ? placed : tall}
              label={label}
            />
          </NeedsYouGroup>
        )
      })}
    </div>
  )
}
