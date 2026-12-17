import { useAppStore } from '@/store'
import { readBots, subscribeToBotChanges } from '@/lib/bot-catalog-snapshot'
import { botRefKey } from '@/lib/bot-hosts'
import { onKnotportChatDeleted } from '@/lib/agent-session/chat-deletion/knotport-chat-delete'
import { onRuntimeEnvironmentsRetired } from '@/runtime/rpc/environment-revisions/runtime-environment-revision'
import { toRuntimeExecutionHostId } from '../../../../shared/execution-host/execution-host'
import { hasRuntimeRpcErrorCode } from '../../../../shared/remote-runtime/rpc/runtime-rpc-error-code'
import type { BotChatTreeRead } from '../../../../shared/bots/bot-chat-tree'
import type { BotCacheGuard } from './bot-host-read-store'
import { botChatViewer } from './bot-chat-viewer'

export const botChatCacheGuard: BotCacheGuard<BotChatTreeRead> = {
  discardOnError: (error) =>
    ['bot_not_found', 'forbidden', 'unauthorized', 'access_revoked', 'permission_denied'].some(
      (code) => hasRuntimeRpcErrorCode(error, code)
    ),
  watch(invalidate) {
    useAppStore.subscribe((state, previous) => {
      if (
        (state.knotportProfileAuthStatus !== previous.knotportProfileAuthStatus ||
          state.activeKnotportProfileId !== previous.activeKnotportProfileId) &&
        botChatViewer(state) !== botChatViewer(previous)
      ) {
        invalidate(() => true, true)
      }
    })
    let catalog = readBots()
    subscribeToBotChanges(() => {
      const next = readBots()
      if (next === catalog) {
        return
      }
      const current = new Set(next.map(botRefKey))
      const removed = new Set(catalog.map(botRefKey).filter((key) => !current.has(key)))
      catalog = next
      if (removed.size) {
        invalidate((key) => removed.has(key), false)
      }
    })
    onRuntimeEnvironmentsRetired((ids) => {
      const hosts = new Set<string>(ids.map(toRuntimeExecutionHostId))
      invalidate((key) => hosts.has(key.split('\u0000')[0]), false)
    })
    onKnotportChatDeleted(({ hostId, sessionId }) => {
      invalidate(
        (key, read) =>
          key.startsWith(`${hostId}\u0000`) &&
          (!read ||
            read.chats.some(
              (chat) => chat.chatId === sessionId || chat.liveSessionId === sessionId
            )),
        true
      )
    })
  }
}
