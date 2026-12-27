// The groups a bot is busy in, under its chats: "In <group>", and what it does there.
import { Users } from 'lucide-react'
import { toast } from 'sonner'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { SidebarRowName } from '@/components/sidebar/SidebarRowName'
import { formatUiShortTimeAgo } from '@/i18n/short-time-ago'
import { openBotGroup } from '@/lib/bot-group-catalog'
import { useBotGroups } from '@/lib/bot-group-list'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { busyBotGroups, type BotChatTreeGroup } from '../../../../shared/bots/bot-chat-activity'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { BotChatActivityLine } from './BotChatActivityLine'

export function BotSidebarGroupRooms({
  bot,
  groups,
  onOpen
}: {
  bot: Bot
  groups: readonly BotChatTreeGroup[]
  onOpen: () => void
}): React.JSX.Element {
  // Groups are this computer's; a bot on another host lists that host's, which open only there.
  const records = useBotGroups(bot.hostId === LOCAL_EXECUTION_HOST_ID)
  return (
    <>
      {busyBotGroups(groups).map((group) => (
        <GroupRoomRow
          key={group.groupId}
          bot={bot}
          group={group}
          record={records.find((entry) => entry.id === group.groupId) ?? null}
          onOpen={onOpen}
        />
      ))}
    </>
  )
}

function GroupRoomRow({
  bot,
  group,
  record,
  onOpen
}: {
  bot: Bot
  group: BotChatTreeGroup
  record: BotGroup | null
  onOpen: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const open = record
    ? () => {
        const tryOpen = (): void => {
          void openBotGroup(record)
            .then(onOpen)
            .catch(() =>
              toast.error(t('emptyState.bots.couldNotOpenGroup', 'Couldn’t open this group'), {
                action: {
                  label: t('emptyState.retry', 'Try again'),
                  onClick: tryOpen
                }
              })
            )
        }
        tryOpen()
      }
    : undefined
  return (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        disabled={!open}
        data-sidebar-interactive-row=""
        onClick={open}
        className="flex h-6 min-w-0 items-center gap-1.5 rounded-md pr-2 pl-1 text-xs text-muted-foreground outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <Users className="size-3 shrink-0" />
        <SidebarRowName className="flex-1 text-left text-foreground">
          {t('bots.activity.inGroup', 'In {{name}}', { name: group.name })}
        </SidebarRowName>
        {group.lastActiveAt > 0 ? (
          <span className="shrink-0 text-2xs tabular-nums">
            {formatUiShortTimeAgo(group.lastActiveAt, intlLocale)}
          </span>
        ) : null}
      </button>
      <BotChatActivityLine activity={group.activity} hostId={bot.hostId} className="pr-2 pl-5.5" />
    </div>
  )
}
