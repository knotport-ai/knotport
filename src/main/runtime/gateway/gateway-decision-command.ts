import type { GatewayCommand } from '../../../shared/gateway/gateway-v1'
import type { GatewayDecision } from './gateway-command-authority'

type DecisionCommand = Extract<GatewayCommand, { type: 'answerDecision' | 'dismissDecision' }>

/** A command on one open decision, held to the revision its sender saw and run one at a time per decision. */
export function isDecisionCommand(command: GatewayCommand): command is DecisionCommand {
  return command.type === 'answerDecision' || command.type === 'dismissDecision'
}

/** Whatever its state, only a bot item's question can end unanswered. */
export function refusesDismissal(
  command: DecisionCommand,
  decision: GatewayDecision | undefined
): boolean {
  return (
    command.type === 'dismissDecision' &&
    decision?.target !== undefined &&
    decision.target.kind !== 'botItem'
  )
}
