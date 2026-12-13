// Lets the bot-facing runtime method reach the desktop's collaboration host without startup coupling.
import type { BotOutputProposal } from '../../shared/conversations/collaboration-bot-output-wire'

export type BotOutputProposer = {
  propose: (input: {
    spaceId: string
    botId: string
    botName: string
    sourcePath: string
    name?: string
    note?: string
  }) => Promise<BotOutputProposal>
  status: (proposalId: string) => BotOutputProposal | null
}

let installed: BotOutputProposer | null = null

export function installBotOutputProposer(proposer: BotOutputProposer | null): void {
  installed = proposer
}

export function getBotOutputProposer(): BotOutputProposer | null {
  return installed
}
