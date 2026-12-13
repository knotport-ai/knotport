// Canonical effective-state resolution for conversation Bot runs shared across the chat
// transcript, left sidebar tree, right-sidebar Home panel, and main-process snapshots.
import type { ActiveAgentRunView, GroupBotMemberView } from './chat-view'

export type AgentRunBotMemberLike = Pick<
  GroupBotMemberView,
  'botId' | 'hostOnline' | 'membershipState'
>

/**
 * Resolves the effective state of a Bot run given the conversation's `botMembers`.
 * - Explicit `'offline'` stays `'offline'`.
 * - A run whose target Bot is no longer active is `'offline'`.
 * - A `'queued'` run targeting a Bot with `hostOnline === false` is `'offline'`.
 * - `'claimed'` and `'working'` reflect active execution unless reconciled offline on disconnect.
 */
export function resolveEffectiveAgentRunState(
  run: Pick<ActiveAgentRunView, 'botId' | 'state'>,
  botMembers?: readonly AgentRunBotMemberLike[]
): ActiveAgentRunView['state'] {
  if (run.state === 'offline') {
    return 'offline'
  }
  const member = botMembers?.find((b) => b.botId === run.botId)
  if (member && member.membershipState !== 'active') {
    return 'offline'
  }
  if (run.state === 'queued' && member && member.hostOnline === false) {
    return 'offline'
  }
  return run.state
}

/** True only when a Bot run is actively claimed or working (never offline or merely queued). */
export function isAgentRunActivelyWorking(
  run: Pick<ActiveAgentRunView, 'botId' | 'state'>,
  botMembers?: readonly AgentRunBotMemberLike[]
): boolean {
  const effective = resolveEffectiveAgentRunState(run, botMembers)
  return effective === 'claimed' || effective === 'working'
}

/** Normalizes a list of active runs using `resolveEffectiveAgentRunState`. */
export function applyEffectiveAgentRunStates<
  TRun extends Pick<ActiveAgentRunView, 'botId' | 'state' | 'stepLabel'>
>(runs: readonly TRun[], botMembers?: readonly AgentRunBotMemberLike[]): TRun[] {
  let changed = false
  const next = runs.map((run) => {
    const effective = resolveEffectiveAgentRunState(run, botMembers)
    if (effective === run.state) {
      return run
    }
    changed = true
    return { ...run, state: effective, stepLabel: effective === 'offline' ? null : run.stepLabel }
  })
  return changed ? next : (runs as TRun[])
}
