import type { ProviderProcessLaunch } from '../../provider-process/provider-process-launch'
import { botOwnerGithubLaunch, type BotOwnerGithubTurn } from '../../security/github-bot-owner-turn'
import { readCodexThreadId, readCodexTurnId } from './codex-structured-thread-facts'

export function claimCodexBotOwnerTurn(
  launch: ProviderProcessLaunch,
  directGuardedLaunch: boolean
): BotOwnerGithubTurn | undefined {
  const scope = launch.sandbox?.githubBrokerScope
  const tag = scope && 'repository' in scope ? scope.botTurnSpawnToken : undefined
  if (!tag) {
    return undefined
  }
  const sessionId = launch.sandbox?.sessionId
  const turn = sessionId ? botOwnerGithubLaunch(sessionId, tag) : undefined
  if (!directGuardedLaunch || !turn?.claimConnection()) {
    throw new Error('The Bot Home owner turn requires a fresh guarded provider')
  }
  return turn
}

export function observeCodexBotOwnerTurn(
  turn: BotOwnerGithubTurn | undefined,
  frame: Record<string, unknown>
): void {
  if (turn && typeof frame.method === 'string' && frame.id === undefined) {
    turn.observe(frame.method, readCodexThreadId(frame.params), readCodexTurnId(frame.params))
  }
}

export function codexBotOwnerTurnReply(
  turn: BotOwnerGithubTurn | undefined,
  method: string,
  params: Record<string, unknown> | undefined,
  onReply: ((reply?: unknown) => void) | undefined
): ((reply?: unknown) => void) | undefined {
  if (!turn) {
    return onReply
  }
  if (method === 'turn/start') {
    if (!turn.beginInput(params?.clientUserMessageId, params?.threadId)) {
      throw new Error('This provider is reserved for one direct Bot Home turn')
    }
    const policy = params?.sandboxPolicy
    if (
      !policy ||
      typeof policy !== 'object' ||
      !('type' in policy) ||
      policy.type !== 'dangerFullAccess'
    ) {
      turn.end()
      return onReply
    }
    return (reply) => {
      turn.acknowledgeInput(readCodexTurnId(reply))
      onReply?.(reply)
    }
  }
  if (method === 'turn/steer' || method === 'thread/compact/start' || method === 'thread/fork') {
    turn.end()
    throw new Error('This provider cannot accept another input')
  }
  if (method === 'turn/interrupt') {
    turn.end()
  }
  return onReply
}

export function endCodexBotOwnerInputOnFailure(
  turn: BotOwnerGithubTurn | undefined,
  method: string,
  reject: (error: Error) => void
): (error: Error) => void {
  return turn && method === 'turn/start'
    ? (error) => {
        turn.end()
        reject(error)
      }
    : reject
}
