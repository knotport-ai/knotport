// `knotport network space-publish`: a group bot asks its owner to post one output file into the
// shared space of the group it is serving. The owner approves in Network > Shared with me.
import path from 'node:path'
import { readInjectedAgentSessionId } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import type { CommandHandler } from '../dispatch/dispatch'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { stringFlag } from './network-format'

type ProposalResult = { proposalId: string; name: string; state: string; message: string }

export const handleNetworkSpacePublish: CommandHandler = async (ctx) => {
  const raw = stringFlag(ctx, 'path') ?? stringFlag(ctx, 'file')
  if (!raw) {
    throw new RuntimeClientError('invalid_argument', 'Name the file to post: space-publish <path>.')
  }
  const response = await ctx.client.call<ProposalResult>('collaboration.botOutputs.propose', {
    path: path.resolve(process.cwd(), raw),
    spaceId: stringFlag(ctx, 'space'),
    name: stringFlag(ctx, 'name'),
    note: stringFlag(ctx, 'note'),
    callerSessionId: readInjectedAgentSessionId() ?? undefined
  })
  printResult(response, ctx.json, (result) => `${result.message}\nProposal: ${result.proposalId}`)
}
