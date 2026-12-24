import type { Bot, BotAgent } from '../../../../shared/bot-types'
import type { BotProposal } from '../../../../shared/bots/bot-proposal'
import type { ExecutionHostId } from '../../../../shared/execution-host/execution-host'
import type { NewBotShareSource } from './sharing/new-bot-from-share'
import type { BotOfferDialogAcceptance } from './use-bot-offer-host-choice'

export type NewBotDialogProps = {
  open: boolean
  onOpenChange: (open: boolean, made?: Bot) => void
  onCreated?: (bot: Bot) => void
  initialName?: string
  initialPurpose?: string
  initialAgent?: BotAgent
  agentAskedBy?: string
  takingOver?: true
  proposal?: BotProposal
  origin?: string
  returnFocusTo?: React.RefObject<HTMLElement | null>
  onImport?: () => void
  hosts?: readonly ExecutionHostId[]
  offerHostId?: ExecutionHostId
  fromShare?: NewBotShareSource
  offerAcceptance?: BotOfferDialogAcceptance
}
