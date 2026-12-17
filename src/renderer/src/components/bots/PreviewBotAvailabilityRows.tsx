import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { callBotRpc } from '@/lib/bot-hosts'
import type { GroupBotMemberView } from '../../../../shared/conversations/chat-view'
import type { Bot } from '../../../../shared/bot-types'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { usePeople } from '../people/use-people'
import { BotAvatar } from './BotAvatar'
import { filterByName } from './BotPickList'
import { botErrorMessage } from './bot-presentation'
import { usePreviewBotEnrollment } from './PreviewBotPeopleAccess'

export function PreviewBotAvailabilityRows({
  query,
  excludedIds,
  confirmedEmpty,
  retainFocus
}: {
  query?: string
  excludedIds: ReadonlySet<string>
  confirmedEmpty?: boolean
  retainFocus?: boolean
}) {
  const t = useTranslate()
  const bots = useBots()
  const preview = usePreviewBotEnrollment()
  const { snapshot } = usePeople()
  const [enabling, setEnabling] = useState<string | null>(null)
  const devicePending = snapshot.kind !== 'off' && snapshot.devicePendingReview
  const search = query?.trim() ?? ''
  const candidates = preview
    ? filterByName(
        bots.filter((bot) => !excludedIds.has(bot.id)),
        search,
        (bot) => bot.name
      )
    : []
  const enable = async (bot: Bot) => {
    setEnabling(bot.id)
    try {
      await callBotRpc(bot, 'bots.update', { botId: bot.id, updates: {}, previewPeople: true })
    } catch (error) {
      toast.error(botErrorMessage(error))
    } finally {
      setEnabling(null)
    }
  }
  if (!preview || candidates.length === 0) {
    return confirmedEmpty ? (
      <p role="status" className="px-2 py-1.5 text-xs text-muted-foreground">
        {search
          ? t('bots.search.noMatches', 'No matches')
          : t('bots.previewPeople.noAvailable', 'No bots are available in this conversation.')}
      </p>
    ) : null
  }
  return candidates.map((bot) => {
    const refused = preview.refusedIds?.some((id) => id === bot.id)
    const pending = !refused && preview.admittedIds.some((id) => id === bot.id)
    const canEnable =
      bot.hostId === LOCAL_EXECUTION_HOST_ID &&
      snapshot.kind === 'ready' &&
      !devicePending &&
      !refused &&
      !bot.paused &&
      (preview.localIds.some((id) => id === bot.id) ||
        preview.inspection?.sameHostIds.some((id) => id === bot.id))
    const hint = devicePending
      ? t('bots.previewPeople.confirmDevice', 'Confirm this device in Account Settings.')
      : bot.paused
        ? t('bots.chat.mentionPaused', 'Paused')
        : pending
          ? t('bots.previewPeople.connecting', 'Connecting this bot to People…')
          : preview.retiredIds.some((id) => id === bot.id)
            ? t('bots.previewPeople.retired', 'This bot was removed from People.')
            : canEnable
              ? t('bots.previewPeople.verifiedHere', 'Verified on this installation.')
              : bot.hostId === LOCAL_EXECUTION_HOST_ID && !preview.inspection && !refused
                ? t(
                    'bots.previewPeople.checkUnavailable',
                    'Ownership check unavailable. Use the original installation.'
                  )
                : t(
                    'bots.previewPeople.useOriginal',
                    'Unavailable here. Use its original installation or ask its owner to invite it.'
                  )
    return (
      <div
        key={bot.id}
        data-preview-bot-availability={bot.id}
        className="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1.5"
      >
        <BotAvatar bot={bot} className="size-6 shrink-0" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-medium">{bot.name}</div>
          <div className="text-2xs text-muted-foreground">{hint}</div>
        </div>
        {canEnable && !pending ? (
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={enabling !== null}
            onMouseDown={retainFocus ? (event) => event.preventDefault() : undefined}
            onClick={() => void enable(bot)}
          >
            {t('bots.previewPeople.enableExisting', 'Enable in People')}
          </Button>
        ) : null}
      </div>
    )
  })
}

export function PreviewGroupBotAvailability({
  query,
  offered,
  invited
}: {
  query: string
  offered: readonly Bot[]
  invited: readonly GroupBotMemberView[]
}) {
  return (
    <PreviewBotAvailabilityRows
      query={query}
      excludedIds={new Set([...offered.map((bot) => bot.id), ...invited.map((bot) => bot.botId)])}
    />
  )
}
