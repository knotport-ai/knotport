import { useBotForWorkspace } from '@/components/bots/bot-workspace'
import { useBots } from '@/lib/bot-catalog'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import type { Bot } from '../../../../../shared/bot-types'
import { useNativeChatVisualOwner } from '../media/visuals/native-chat-visual-owner'

/** The bot whose item an ask in this chat is about: the chat's own, or on its computer the one it was
 *  handed over from (`ownerId`). */
export function useNativeChatAskedBot(): (ownerId: string | undefined) => Bot | undefined {
  const owner = useNativeChatVisualOwner()
  const home = useBotForWorkspace(
    owner?.worktreeId ?? null,
    owner ? getRuntimeTargetHostId(owner.target) : undefined
  )
  const bots = useBots()
  return (ownerId) =>
    home && ownerId && ownerId !== home.id
      ? bots.find((bot) => bot.hostId === home.hostId && bot.id === ownerId)
      : (home ?? undefined)
}
