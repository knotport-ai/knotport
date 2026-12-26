import { useMemo } from 'react'
import { isListedBotHost } from '@/lib/bot-hosts'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { useBotAvatarSrc, useBotUpload, type BotUpload } from './bot-avatar-image'
import { isChiefOfStaffBot } from '../../../../shared/bots/chief-of-staff-policy'
import type { ChiefOfStaffAvatarState } from './chief-of-staff-avatar'
import { botInitial } from '../../../../shared/bots/bot-avatar-fallback'
import { useNativeChatTabOwnerWorktreeId } from '../native-chat/pane/ownership/use-native-chat-tab-owner'
import type { NativeChatStructuredViewProps } from '../native-chat/native-chat-view-types'
import { useBots, useBotsEnabled } from '@/lib/bot-catalog'
import { useAppStore } from '@/store'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { parseWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { botOwnsChatSession } from '../../../../shared/bots/bot-chat-identity'
import { selectFolderWorkspaceOnHost } from '../../store/folder-workspaces/folder-workspace-record-index'

export type BotChatIdentity = {
  showName?: boolean
  name: string
  src: string | null
  /** Shown when `src` can't be drawn: the generated face of a bot whose picture came from elsewhere. */
  fallbackSrc?: string | null
  fallback: string
  /** True when the bot renders the reactive Dawn Puff mascot instead of a Gaze face image. */
  dawnPuff?: boolean
  /** The bot's own picture and its `avatar`, for one that is a drawing. */
  upload?: BotUpload | null
  avatar?: string | null
  /** Optional state override for a picture that acts it out (`idle`, `working`, `needs-you`, `done`). */
  reactiveState?: ChiefOfStaffAvatarState
}

// Reads nothing: no upload to load.
const NO_BOT_AVATAR: Parameters<typeof useBotAvatarSrc>[0] = {
  id: '',
  hostId: LOCAL_EXECUTION_HOST_ID,
  avatar: null
}

/** The bot whose chat this is, from the catalog of the host that owns the session. */
export function useBotChatIdentity(
  workspaceId: string | null,
  sessionId: string | null,
  target: RuntimeClientTarget
) {
  const enabled = useBotsEnabled()
  const scope = parseWorkspaceKey(workspaceId ?? '')
  const folderId = scope?.type === 'folder' ? scope.folderWorkspaceId : null
  const hostId = getRuntimeTargetHostId(target)
  const listed = isListedBotHost(hostId)
  const workspace = useAppStore((state) =>
    listed && folderId ? selectFolderWorkspaceOnHost(state, folderId, hostId) : undefined
  )
  const bots = useBots(enabled && workspace !== undefined)
  return (
    bots.find(
      (bot) =>
        bot.hostId === hostId &&
        bot.folderWorkspaceId === workspace?.id &&
        botOwnsChatSession(bot, sessionId, workspace.externalConversations)
    ) ?? null
  )
}

export function useBotChatOwner(
  props: Pick<NativeChatStructuredViewProps, 'tabId' | 'sessionId' | 'target'>
) {
  const ownerWorktreeId = useNativeChatTabOwnerWorktreeId(props.tabId)
  const turnBot = useBotChatIdentity(ownerWorktreeId, props.sessionId, props.target)
  const avatarTarget = turnBot ?? NO_BOT_AVATAR
  const upload = useBotUpload(avatarTarget)
  const src = useBotAvatarSrc(avatarTarget)
  // Keyed on what it shows, not the Bot object: a re-read bot is a new object, and a new identity here
  // would re-render every mounted row of the chat.
  const name = turnBot?.name ?? null
  const fallback = turnBot ? botInitial(turnBot.name) : null
  const avatar = avatarTarget.avatar
  const dawnPuff = Boolean(turnBot && isChiefOfStaffBot(turnBot) && upload === null)
  const identity = useMemo<BotChatIdentity | null>(
    () =>
      name !== null && fallback !== null
        ? {
            name,
            src,
            fallback,
            ...(upload?.drawing ? { upload, avatar } : {}),
            ...(dawnPuff ? { dawnPuff: true } : {})
          }
        : null,
    [name, src, fallback, upload, avatar, dawnPuff]
  )
  return { ownerWorktreeId, turnBot: identity, bot: turnBot }
}
