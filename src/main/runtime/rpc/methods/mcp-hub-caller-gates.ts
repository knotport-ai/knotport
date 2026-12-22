// Who may change or read which agents use Knotport.
import { sessionCallerOf } from '../../orchestration/addressing/orchestration-caller-identity'
import { InvalidArgumentError, type RpcContext } from '../core'

const OWNER_ONLY = 'Only the owner decides which agents use Knotport, on this computer.'

/** A bot, a worker, a plugin or a call already running for an agent; each could widen its own reach. */
function actsForAnAgent(ctx: RpcContext): boolean {
  return (
    ctx.agentPrincipal !== undefined ||
    ctx.agentBrokerChannel === true ||
    ctx.plugin !== undefined ||
    ctx.caller?.kind === 'agent-session' ||
    ctx.caller?.kind === 'approved-write' ||
    ctx.caller?.kind === 'mcp-hub' ||
    (ctx.caller?.kind === 'paired-device' && ctx.caller.agent === true) ||
    ctx.orchestrationCompatibilityEvidence?.agentSessionId !== undefined ||
    Boolean(sessionCallerOf(ctx.orchestrationCaller))
  )
}

/** The owner's window, or the owner's own shell. */
export function ownerHere(ctx: RpcContext): void {
  if (
    actsForAnAgent(ctx) ||
    ctx.pairedDeviceId !== undefined ||
    ctx.caller?.kind === 'paired-device' ||
    (ctx.callerScope !== undefined && ctx.callerScope.kind !== 'owner')
  ) {
    throw new InvalidArgumentError(OWNER_ONLY)
  }
}

/** The owner's phone may look, but changes nothing. */
export function ownerAnywhere(ctx: RpcContext): void {
  const scope = ctx.callerScope?.kind
  if (actsForAnAgent(ctx) || (scope !== undefined && scope !== 'owner' && scope !== 'mobile')) {
    throw new InvalidArgumentError(OWNER_ONLY)
  }
}

/** The owner's window alone: what it asks for has no command, so a shell asking is an agent. */
export function ownerWindowOnly(ctx: RpcContext): void {
  ownerHere(ctx)
  if (ctx.caller !== undefined && ctx.caller.kind !== 'desktop') {
    throw new InvalidArgumentError(OWNER_ONLY)
  }
}
