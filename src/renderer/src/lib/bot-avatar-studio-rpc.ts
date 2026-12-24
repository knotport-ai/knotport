import type { BotAvatarDrawParams } from '../../../shared/rpc-contract/bot-avatar-params'
import type { AvatarStudioResult } from '../../../shared/bots/avatar-studio-result'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { ownBotHost } from './bot-hosts'

// Past the host's own 240 s limit, so its answer arrives rather than a transport timeout.
const DRAW_TIMEOUT_MS = 270_000

/** Drawn by the agents signed in on this computer, whichever computer the bot runs on. */
export function drawBotAvatar(params: BotAvatarDrawParams): Promise<AvatarStudioResult> {
  return callRuntimeRpc<AvatarStudioResult>(ownBotHost().target, 'bots.avatar.draw', params, {
    timeoutMs: DRAW_TIMEOUT_MS
  })
}

export function cancelBotAvatarDraw(requestId: string): void {
  void callRuntimeRpc(ownBotHost().target, 'bots.avatar.cancelDraw', { requestId }).catch(
    () => undefined
  )
}
