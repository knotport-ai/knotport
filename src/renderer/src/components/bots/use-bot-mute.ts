import { useCallback } from 'react'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { editTopics, useBotMuted } from './use-chat-topics'

export type BotMute = { muted: boolean; toggle: () => void }

/** A bot's one mute. Its computer keeps it, so every device agrees. "Mute Notifications" from before it
 *  was kept there still silences this computer, and unmuting takes both back. */
export function useBotMute(bot: Bot): BotMute {
  const workspaceId = folderWorkspaceKey(bot.folderWorkspaceId)
  const onHost = useBotMuted(bot)
  const here = useAppStore((s) => s.notificationsMutedByWorktree?.[workspaceId] === true)
  const muted = onHost || here
  const toggle = useCallback(() => {
    if (here) {
      useAppStore.getState().toggleWorktreeNotificationsMuted(workspaceId)
    }
    if (onHost === muted) {
      void editTopics(bot, { action: 'mute', muted: !muted })
    }
  }, [bot, here, muted, onHost, workspaceId])
  return { muted, toggle }
}
