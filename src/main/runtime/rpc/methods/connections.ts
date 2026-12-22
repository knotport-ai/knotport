// Reads behind Settings › Connections that join the grant table with the bots and attached agents.
import { ConnectionsReadParams } from '../../../../shared/rpc-contract/connections-params'
import { connectionsAccountUsage, connectionsBotIdentities } from '../../connections-runtime'
import { defineMethod } from '../core'
import { ownerAnywhere } from './mcp-hub-caller-gates'

const access = { permission: 'workspace', share: 'not-shared' } as const

export const ACCOUNT_USAGE_METHODS = [
  defineMethod({
    name: 'contextAdapters.listAccountUsage',
    ...access,
    params: ConnectionsReadParams,
    handler: async (_params, ctx) => {
      ownerAnywhere(ctx)
      return { accounts: await connectionsAccountUsage(ctx.runtime) }
    }
  })
] as const

export const BOT_IDENTITY_METHODS = [
  defineMethod({
    name: 'bots.identities.list',
    ...access,
    params: ConnectionsReadParams,
    handler: async (_params, ctx) => {
      ownerAnywhere(ctx)
      return { bots: await connectionsBotIdentities(ctx.runtime) }
    }
  })
] as const
