import { BotOrganizeMenu } from './BotOrganizeMenu'
import { useMessageCounts } from '@/attention/unread/message-counts'
import React, { useEffect, useState } from 'react'
import { botStarKey } from '@/components/sidebar/pages/sidebar-star-keys'
import { Crown } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { SIDEBAR_ROW_PICTURE_CLASS_NAME } from '@/components/sidebar/sidebar-row-picture'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { openBotHomeTab, updateBot } from '@/lib/bot-catalog'
import { cn } from '@/lib/class-names'
import { useSharedBotPendingOpen } from '@/lib/shared-bot-pending-open'
import { useAppStore } from '@/store'
import { useBotBriefed, useBotUpNextUnseen } from '@/lib/bot-up-next-unseen'
import type { Bot } from '../../../../shared/bot-types'
import {
  isBotPinnedAtTop,
  isBotSingleSession,
  isChiefOfStaffBot
} from '../../../../shared/bots/chief-of-staff-policy'
import { isCloudBackedBotAgent } from '../../../../shared/bots/bot-agent-choices'
import type { FolderWorkspace } from '../../../../shared/folder-workspaces/folder-workspace-types'
import { botErrorMessage } from './bot-presentation'
import { botFaceWorking } from '../../../../shared/avatars/bot-face-working'
import { BotAvatar } from './BotAvatar'
import { mapWorktreeStatusToCosAvatarState } from './chief-of-staff-avatar'
import { botRowLineAge, BotRowLineView } from './BotRowActivityLine'
import { useBotMute } from './use-bot-mute'
import { BotRowMenuFooter, BotRowMenuItems } from './BotRowContextMenu'
import { BotRowNewChatMenuItem } from './BotRowNewChatMenuItem'
import { BotSidebarRow } from './BotSidebarRow'
import { BotHoverDetails, useBotRowDetails } from './BotHoverDetails'
import {
  BotChatGroupActivity,
  useChatGroupActivityLabel,
  type BotRowActivity
} from './BotChatGroupActivity'
import { usageLimitStopTip } from './BotUsageLimitMark'
import { BotUpNextCount } from './BotUpNextCount'
import { revealBotUpNext } from './bot-up-next-reveal'
import { setBotPurpose } from './bot-purpose-cache'
import { botSidebarEntryKey } from './bot-sidebar-entry-keys'
import { isBotPinned } from '@/components/sidebar/sidebar-pin-sorting'
import { BotShareMark, useBotShareLine } from './sharing/BotShareMark'
import { useSharedBotHostOf } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import { BotTeamShareDialogHost } from './team-share/BotTeamShareDialogHost'
import { useBotPanelSharing } from './team-share/use-bot-panel-sharing'
import {
  BotRowCloudBadge,
  BotRowHostIcon,
  BotRowFoldToggle,
  type BotRowFold
} from './BotRowControls'
import { openBotFromSidebar, openBotHomePanelFromSidebar } from './open-bot-from-sidebar'

export { BotRowFoldToggle, type BotRowFold, openBotFromSidebar, openBotHomePanelFromSidebar }

type BotRowProps = {
  bot: Bot
  home: FolderWorkspace
  isActive: boolean
  hasActiveChild?: boolean
  chatActivity?: Pick<BotRowActivity, 'needsYou' | 'running'>
  onOpen: () => void
  onOpenRow?: () => void
  /** The fold toggle for a bot with workspaces. */
  fold?: BotRowFold | null
  /** The Bots section's reorder: this row is where a drag starts. */
  dragHandle?: boolean
  beginRename?: boolean
  onBeginRenameConsumed?: () => void
}

export function BotRow({
  bot,
  home,
  isActive,
  hasActiveChild = false,
  chatActivity,
  onOpen,
  onOpenRow,
  fold = null,
  dragHandle = false,
  beginRename = false,
  onBeginRenameConsumed
}: BotRowProps): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const details = useBotRowDetails(bot, home)
  const { workspaceId, status, hostLabel, down, offline, description, line, limit, now } = details
  const isUnread = home.isUnread && !offline
  const suggestions = useBotUpNextUnseen(bot)
  const briefed = useBotBriefed(bot)
  const hasUpNext = suggestions + briefed > 0
  const age = offline ? null : botRowLineAge(line, now, intlLocale)
  const shareLine = useBotShareLine(bot)
  const pendingOpen = useSharedBotPendingOpen()
  const opening = pendingOpen?.hostId === bot.hostId && pendingOpen.botId === bot.id
  // A teammate's agent: its owner's computer runs it, named by the share mark, and only the owner manages it.
  const shared = useSharedBotHostOf(bot.hostId) !== null
  const isCloudBot = isCloudBackedBotAgent(bot.agent)
  const hostPill = hostLabel && !shared ? <BotRowHostIcon label={hostLabel} /> : null
  const superHint = isChiefOfStaffBot(bot)
    ? t(
        'bots.chiefOfStaff.roleHint',
        'Ask me to create a bot, delegate a task, or summarize what needs your decision.'
      )
    : null
  const superLabel = t('bots.row.super', 'Super')
  const nameMark =
    superHint || shareLine || isCloudBot ? (
      <>
        {superHint ? (
          // A narrow sidebar keeps the crown alone, so the name keeps its room; the word stays in
          // the tag's tooltip and its spoken name.
          <Badge
            variant="sidebarRole"
            className="shrink-0"
            data-slot="bot-chief-of-staff-badge"
            title={superLabel}
            aria-label={superLabel}
          >
            <Crown className="shrink-0" aria-hidden="true" />
            <span className="@max-[227px]/bot-row:sr-only">{superLabel}</span>
            <span className="sr-only">. {superHint}</span>
          </Badge>
        ) : null}
        {isCloudBot ? <BotRowCloudBadge /> : null}
        {shareLine ? <BotShareMark line={shareLine} /> : null}
      </>
    ) : null
  // The Bots search matches purposes from what each listed row shows; it never reads SOUL.md.
  const purposeKey = botSidebarEntryKey(bot)
  const unreadCount = useMessageCounts((s) => s.rows.get(purposeKey) ?? 0)
  const quiet = useMessageCounts((s) => s.dots.has(purposeKey))
  const mute = useBotMute(bot)
  useEffect(() => {
    setBotPurpose(purposeKey, description)
  }, [purposeKey, description])
  useEffect(() => () => setBotPurpose(purposeKey, null), [purposeKey])

  // A double-click's second click belongs to rename, and a held key never advances the cycle.
  const open = (event: { detail: number; repeat?: boolean }): void => {
    if (!(event.detail > 1 || event.repeat)) {
      if (onOpenRow) {
        onOpenRow()
      } else {
        openBotFromSidebar(bot, onOpen)
      }
    }
  }
  const { sharing, setSharing, sharingOffered } = useBotPanelSharing()
  const [pointerOn, setPointerOn] = useState(false)
  const pinned = useAppStore((s) => isBotPinned(s.pinnedBotIds, bot))
  const togglePinnedBot = useAppStore((s) => s.togglePinnedBot)
  const pinnedAtTop = isBotPinnedAtTop(bot)
  const singleSession = isBotSingleSession(bot)
  const faceWorking = !offline && botFaceWorking(status, fold?.counts ?? null)
  const attention = {
    needsYou:
      offline || bot.paused
        ? 0
        : Math.max(
            details.needsYouCount,
            chatActivity?.needsYou ?? 0,
            fold?.counts.permission ?? 0,
            Number(status === 'permission' || Boolean(limit && !limit.stop.auto))
          ),
    unread: unreadCount,
    quiet,
    running:
      offline || bot.paused
        ? 0
        : Math.max(
            details.activeTaskCount,
            chatActivity?.running ?? 0,
            fold?.counts.working ?? 0,
            Number(faceWorking)
          )
  }
  const attentionLabel = useChatGroupActivityLabel(attention)
  const priority = attentionLabel ? (
    <BotChatGroupActivity
      activity={attention}
      label={attentionLabel}
      count={attention.needsYou || attention.unread ? 'always' : 'never'}
    />
  ) : null
  const shownLine =
    line?.kind === 'needYouElsewhere' || line?.kind === 'permissionNeeded' ? null : line
  return (
    <>
      <BotSidebarRow
        avatar={
          <BotAvatar
            bot={bot}
            // Only the bot under the pointer or open in front moves; every other face is still. A
            // drawing also moves while its bot works or waits.
            moving={(pointerOn || isActive) && faceWorking}
            lively={pointerOn || isActive}
            reactiveState={mapWorktreeStatusToCosAvatarState(offline ? null : status, faceWorking)}
            className={cn(SIDEBAR_ROW_PICTURE_CLASS_NAME, 'text-sm')}
          />
        }
        name={bot.name}
        nameMark={nameMark}
        workspaceId={workspaceId}
        hostId={bot.hostId}
        status={offline ? null : status}
        attentionLabel={attentionLabel}
        unreadCount={unreadCount}
        isUnread={isUnread}
        isActive={isActive || opening}
        hasActiveChild={hasActiveChild}
        expanded={fold ? !fold.folded : undefined}
        dimmed={bot.paused || offline}
        actionsDisabled={offline || shared}
        dragHandle={dragHandle}
        beginRename={beginRename}
        onBeginRenameConsumed={onBeginRenameConsumed}
        onOpen={open}
        onRename={async (name) => {
          try {
            await updateBot(bot, { name })
          } catch (error) {
            throw new Error(botErrorMessage(error))
          }
        }}
        age={attentionLabel ? null : age}
        line={
          // Time by the name, Up next count under it; both end where the fold strip starts.
          shownLine || limit || description || hasUpNext || hostPill || offline ? (
            <BotRowLineView
              line={shownLine}
              limit={limit}
              title={limit ? usageLimitStopTip(t, limit.stop) : undefined}
              fallback={description}
              unread={isUnread}
              now={now}
              down={down}
              leading={hostPill}
              trailing={
                hasUpNext && !offline ? (
                  <BotUpNextCount
                    suggestions={suggestions}
                    briefed={briefed}
                    onReveal={() => {
                      if (!openBotFromSidebar(bot, onOpen)) {
                        return
                      }
                      if (briefed > 0) {
                        // Its briefings are in Home, whatever tab its page was left on.
                        void openBotHomeTab(bot)
                      } else {
                        revealBotUpNext(bot.id)
                      }
                    }}
                  />
                ) : null
              }
            />
          ) : null
        }
        trailing={
          fold ? (
            <BotRowFoldToggle
              organize={<BotOrganizeMenu bot={bot} />}
              botName={bot.name}
              fold={fold}
              working={false}
              priority={priority}
            />
          ) : (
            priority
          )
        }
        onPointerOn={setPointerOn}
        hoverDetails={(keyboardFocus) => (
          <BotHoverDetails
            bot={bot}
            details={details}
            roleHint={superHint}
            showHostOnFocus={keyboardFocus}
            onOpenHome={() => openBotHomePanelFromSidebar(bot, onOpen)}
          />
        )}
        menuLead={
          singleSession ? null : (
            <BotRowNewChatMenuItem
              bot={bot}
              workspaceId={workspaceId}
              shared={shared}
              disabled={offline}
            />
          )
        }
        star={botStarKey(bot)}
        pin={
          pinnedAtTop
            ? undefined
            : { pinned, onToggle: () => togglePinnedBot(purposeKey, [bot.id]) }
        }
        mute={mute}
        menuItems={
          shared ? null : (
            <BotRowMenuItems
              bot={bot}
              home={home}
              offline={offline}
              onShare={sharingOffered ? () => setSharing('people') : undefined}
            />
          )
        }
        menuFooter={shared ? null : <BotRowMenuFooter bot={bot} offline={offline} />}
      />
      {sharing === 'people' ? (
        <BotTeamShareDialogHost bot={bot} onClose={() => setSharing(null)} />
      ) : null}
    </>
  )
}
