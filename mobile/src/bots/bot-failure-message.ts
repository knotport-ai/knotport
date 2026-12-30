import { translate } from '../i18n/mobile-i18n'
import { RpcRefusedError } from '../transport/rpc/rpc-refused-error'
import { createBesideConfirmations } from '../../../src/shared/bots/bot-beside-confirm'
import {
  botFailureText,
  readBotFailure,
  type BotFailure
} from '../../../src/shared/bots/bot-failure-copy'

/** A bot failure the host sent by code, in the phone's language; null when it sent none. */
export function botFailureMessage(error: unknown): string | null {
  const failure = refusalBotFailure(error)
  return failure ? botFailureText(failure, translate) : null
}

/** What this phone told its owner a yes may do twice, which their next yes to the same thing says back. */
export const besideConfirmations = createBesideConfirmations(refusalBotFailure)

function refusalBotFailure(error: unknown): BotFailure | null {
  const data = error instanceof RpcRefusedError ? error.data : undefined
  return readBotFailure(
    typeof data === 'object' && data !== null && 'botFailure' in data ? data.botFailure : undefined
  )
}

/** The server a group add refused for running an older Knotport; its computer updates it. */
export function botFailureOutdatedPeer(error: unknown): string | null {
  const failure = refusalBotFailure(error)
  const host = failure?.code === 'groupPeerTooOld' ? failure.params?.host : undefined
  return typeof host === 'string' && host ? host : null
}
