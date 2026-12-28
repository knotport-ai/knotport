// A group room's title row: when its agents speak, with Manage members a step away for each
// member's own setting, plus workspace code actions on the right.
import { Suspense, useState } from 'react'
import { lazyWithRetry as lazy } from '@/app-shell/startup/lazy-with-retry'
import { Lock } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import type { GroupConversationView } from '../../../../shared/conversations/chat-view'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { NativeChatSettingsButton } from '../native-chat/appearance/NativeChatSettingsButton'
import { ConversationWorkspaceActions } from '../native-chat/pane/actions/ConversationWorkspaceActions'
import { BotGroupSpeakingPicker } from './BotGroupSpeakingControl'

const LazyBotGroupMembersDialog = lazy(() =>
  import('./BotGroupMembersDialog').then((module) => ({ default: module.BotGroupMembersDialog }))
)

export function BotGroupRoomTitleRow({
  room,
  group,
  unifiedGroup,
  onChange
}: {
  /** The room as it reads: a thread's own members. */
  room: BotGroup
  /** The saved group, whose members Manage members edits. */
  group: BotGroup
  unifiedGroup?: GroupConversationView | null
  onChange: (group: BotGroup) => void
}): React.JSX.Element {
  const t = useTranslate()
  const [managing, setManaging] = useState(false)
  return (
    <div className="pane-title-bar z-20" data-chromeless="">
      <span
        data-pane-side="start"
        className="pointer-events-auto flex min-w-0 items-center gap-2 px-1"
      >
        <BotGroupSpeakingPicker
          group={room}
          onChange={onChange}
          onManageMembers={() => setManaging(true)}
        />
        {unifiedGroup?.closedAt ? (
          <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
            <Lock className="size-2.5" />
            {t('bots.groups.closedBadge', 'Closed')}
          </span>
        ) : null}
      </span>
      <div
        data-pane-side="end"
        className="pane-title-actions ml-auto flex shrink-0 items-center gap-0"
      >
        <ConversationWorkspaceActions
          worktreeId={folderWorkspaceKey(group.folderWorkspaceId)}
          bot={null}
          botGroup={group}
        />
        <NativeChatSettingsButton />
      </div>
      {managing ? (
        <Suspense fallback={null}>
          <LazyBotGroupMembersDialog
            group={unifiedGroup ? undefined : group}
            unifiedGroup={unifiedGroup ?? undefined}
            onClose={() => setManaging(false)}
          />
        </Suspense>
      ) : null}
    </div>
  )
}
