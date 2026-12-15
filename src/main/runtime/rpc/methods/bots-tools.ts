import { botShareScopedView } from '../../../bots/team-share/bot-share-scoped-view'
import { forgetBotToolsEpoch } from '../../../bots/bot-tools-revision'
import type { BotOwnTool } from '../../../../shared/bot-tools'
import type { Bot } from '../../../../shared/bot-types'
import {
  BotToolAdd,
  BotToolUpdate,
  BotToolFinishSignIn,
  BotToolTarget,
  BotToolsList,
  BotToolProblems
} from '../../../../shared/rpc-contract/bots-tools-params'
import { botHomeFolder } from '../../../bots/bot-home'
import { forgetBotToolCredentialsAsync } from '../../../bots/bot-tool-credentials-async'
import { revokeBotToolSignIns } from '../../../bots/tool-oauth/bot-tool-oauth-revoke'
import { botOwnTool, readBotToolServers } from '../../../bots/bot-tools-file'
import {
  addSortedBotTool,
  BOT_TOOL_SIGN_IN_NEEDS_UPDATE,
  connectOwnedBotTool,
  ownedBotToolSignInStatus,
  ownedSignInKey
} from '../../../bots/tool-oauth/bot-tool-owned-sign-in'
import { ClaudeMirrorScrubs } from '../../../bots/bot-tool-secret-scrub'
import { existsSync } from 'node:fs'
import { botToolRelay } from '../../../bots/tool-relay/bot-tool-relay'
import {
  botToolProblems,
  hasBotToolsCli,
  listBotTools,
  updateBotTool
} from '../../../bots/bot-tools-host'
import { forgetBotTools, removeBotTool } from '../../../bots/bot-tools-removal'
import {
  botToolSignInStatus,
  connectBotTool,
  forgetBotToolSignIns,
  finishBotToolSignIn
} from '../../../bots/bot-tools-sign-in'
import {
  cancelBotToolHealthChecks,
  sharedBotToolHealthCheck
} from '../../../bots/bot-tool-health-checks'
import { readBotToolDetails, resolveBotToolInput } from '../../../bots/bot-tool-details'
import type { KnotportRuntimeService } from '../../knotport-runtime'
import { appendKnotportChatCard } from '../../knotport-chat-card'
import { defineMethod, sharedByBot } from '../core'
import { verifiedOwnerChatAuthority } from './structured-sessions/creation/structured-agent-session-gate'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { getStructuredAgentSessionHost } from '../../../native-chat/agent-session-wire/host/structured-agent-session-registry'
import { structuredAgentSessionImmediatePermission } from '../../../native-chat/agent-session-wire/options/structured-agent-session-launch-permission'
import {
  claimedOrdinaryOwnerChild,
  ordinaryOwnerInspection
} from '../../../security/ordinary-owner-execution'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { refuseFromLook, targetBot } from './bots-tools-target'
import { botToolServerOf } from './bot-tool-server-source'
import { botToolSignInFolder, botToolsHome } from './bot-tools-home'
export { botToolsHome, toolsHomeFor } from './bot-tools-home'

const scrubs = new WeakMap<KnotportRuntimeService, ClaudeMirrorScrubs>()

/**
 * Moves saved values an older Knotport left in the bot's tools file, and in the Claude config of the
 * account its CLI runs on now, to the credential store; throws when that can't be done.
 */
export async function scrubBotToolSecrets(
  runtime: KnotportRuntimeService,
  bot: Bot
): Promise<void> {
  await readBotToolServers(botHomeFolder(bot))
  if (bot.agent !== 'claude' || !existsSync(botToolSignInFolder(bot.id))) {
    return
  }
  let state = scrubs.get(runtime)
  if (!state) {
    state = new ClaudeMirrorScrubs()
    scrubs.set(runtime, state)
  }
  const home = await botToolsHome(runtime, bot)
  if (hasBotToolsCli(home)) {
    await state.ensure(home)
  }
}

/** Signs a bot's tools out before the bot is deleted; a CLI that can't run doesn't stop the delete. */
export async function forgetDeletedBotTools(
  runtime: KnotportRuntimeService,
  bot: Bot
): Promise<void> {
  forgetBotToolSignIns(bot.id)
  forgetBotToolsEpoch(botHomeFolder(bot))
  await botToolsHome(runtime, bot)
    .then(forgetBotTools)
    .catch((error: unknown) =>
      console.warn("[bots] signing out a deleted bot's tools failed:", error)
    )
  // Whether or not its CLI could run, the bot's token and saved values go with it.
  await botToolRelay
    .revoke(bot.id)
    .catch((error: unknown) =>
      console.warn("[bots] a deleted bot's kept tool grant could not be removed:", error)
    )
  revokeBotToolSignIns(await forgetBotToolCredentialsAsync(botHomeFolder(bot)))
}

export const BOT_TOOLS_METHODS = [
  defineMethod({
    name: 'bots.tools.list',
    ...sharedByBot('workspace'),
    params: BotToolsList,
    handler: async (params, context) => {
      const bot = targetBot(params, context)
      const listed = await listBotTools(await botToolsHome(context.runtime, bot))
      const tools = botShareScopedView(context)?.['bots.tools.list'](listed) ?? listed
      return { ...tools, hostMcpServers: bot.hostMcpServers === true }
    }
  }),
  defineMethod({
    name: 'bots.tools.problems',
    ...sharedByBot('workspace'),
    params: BotToolProblems,
    handler: async (params, context) => {
      const bot = targetBot(params, context)
      const remote = params.scope === 'remote'
      const sessionId = bot.chatSessionId
      const host = getStructuredAgentSessionHost()
      const record = sessionId ? host?.deps.store.getRecord(sessionId) : null
      const ownerAuthority = verifiedOwnerChatAuthority(context)
      const grant =
        sessionId && record && !remote && ownerAuthority?.()
          ? claimedOrdinaryOwnerChild(sessionId, record.lease.runtimeFence)
          : undefined
      const current = () => {
        const active = sessionId ? host?.deps.store.getRecord(sessionId) : null
        const owner = context.runtime.bots.list().find((entry) => entry.id === bot.id)
        return Boolean(
          ownerAuthority?.() &&
          host &&
          active &&
          record &&
          owner &&
          owner.chatSessionId === sessionId &&
          owner.hostId === LOCAL_EXECUTION_HOST_ID &&
          !owner.remoteBot &&
          !owner.paused &&
          !owner.shareViewer &&
          owner.projectGitHubIssueRepo === undefined &&
          owner.folder === bot.folder &&
          owner.folderWorkspaceId === bot.folderWorkspaceId &&
          active.location.workspaceId === folderWorkspaceKey(owner.folderWorkspaceId) &&
          active.location.executionHostId === LOCAL_EXECUTION_HOST_ID &&
          active.location.wslDistro === null &&
          active.provider === owner.agent &&
          active.lease.runtimeFence === record.lease.runtimeFence &&
          structuredAgentSessionImmediatePermission(host.deps, active) === 'full-access'
        )
      }
      const problems = await sharedBotToolHealthCheck(
        bot.id,
        `${bot.agent}\0${remote ? 'remote' : 'all'}\0${grant?.spawnToken ?? 'protected'}`,
        async (signal) => {
          await scrubBotToolSecrets(context.runtime, bot)
          const home = await botToolsHome(context.runtime, bot)
          const nativeInspection = grant
            ? ordinaryOwnerInspection(grant, home.folder, () => !signal.aborted && current())
            : undefined
          return botToolProblems(home, { remote, signal, nativeInspection })
        }
      )
      return {
        problems: botShareScopedView(context)?.['bots.tools.problems'](problems) ?? problems
      }
    }
  }),
  defineMethod({
    name: 'bots.tools.cancelProblems',
    ...sharedByBot('workspace'),
    params: BotToolsList,
    handler: (params, context) => {
      cancelBotToolHealthChecks(targetBot(params, context).id)
      return { cancelled: true }
    }
  }),
  defineMethod({
    name: 'bots.tools.add',
    ...sharedByBot('workspace'),
    params: BotToolAdd,
    handler: async (params, context): Promise<{ tool: BotOwnTool }> => {
      refuseFromLook(params, context)
      const bot = targetBot(params, context)
      const given =
        'config' in params
          ? resolveBotToolInput(params.config)
          : botToolServerOf(params.source, params.name)
      const cli = await botToolsHome(context.runtime, bot)
      const tool = await addSortedBotTool(cli, given, context.signal)
      // Added from the bot's chat: the chat shows it, with its sign-in and a way to remove it.
      const caller = context.pairedDeviceId === undefined ? params.callerSessionId : undefined
      if (caller) {
        const added = { name: tool.name, detail: tool.detail, remote: tool.remote }
        const card = {
          kind: 'tool-added' as const,
          botId: bot.id,
          tool: added,
          addedAt: Date.now()
        }
        appendKnotportChatCard(caller, card, 'showing an added tool in its chat')
      }
      return { tool }
    }
  }),
  defineMethod({
    name: 'bots.tools.context',
    ...sharedByBot('workspace'),
    params: BotToolsList,
    handler: async (params, context) => {
      const cli = await botToolsHome(context.runtime, targetBot(params, context))
      return { folder: cli.folder, platform: process.platform, agent: cli.agent }
    }
  }),
  defineMethod({
    name: 'bots.tools.details',
    ...sharedByBot('workspace'),
    params: BotToolTarget,
    handler: async (params, context) =>
      readBotToolDetails(
        (await botToolsHome(context.runtime, targetBot(params, context))).folder,
        params.name
      )
  }),
  defineMethod({
    name: 'bots.tools.update',
    ...sharedByBot('workspace'),
    params: BotToolUpdate,
    handler: async (params, context) => {
      refuseFromLook(params, context)
      const bot = targetBot(params, context)
      const cli = await botToolsHome(context.runtime, bot)
      const server = await updateBotTool(cli, params.name, params.version, params.config)
      forgetBotToolSignIns(bot.id, params.name)
      return { tool: botOwnTool(server, cli.folder) }
    }
  }),
  defineMethod({
    name: 'bots.tools.remove',
    ...sharedByBot('workspace'),
    params: BotToolTarget,
    handler: async (params, context) => {
      refuseFromLook(params, context)
      const bot = targetBot(params, context)
      await removeBotTool(await botToolsHome(context.runtime, bot), params.name)
      forgetBotToolSignIns(bot.id, params.name)
      return { removed: params.name }
    }
  }),
  defineMethod({
    name: 'bots.tools.connect',
    ...sharedByBot('workspace'),
    params: BotToolTarget,
    handler: async (params, context) => {
      refuseFromLook(params, context)
      const bot = targetBot(params, context)
      const cli = () => botToolsHome(context.runtime, bot)
      const owned = await connectOwnedBotTool(botHomeFolder(bot), params.name, context)
      return owned ?? (await connectBotTool(bot.id, params.name, cli, context.caller))
    }
  }),
  defineMethod({
    name: 'bots.tools.finishSignIn',
    ...sharedByBot('workspace'),
    params: BotToolFinishSignIn,
    handler: async (params, context) => {
      refuseFromLook(params, context)
      const bot = targetBot(params, context)
      if (await ownedSignInKey(botHomeFolder(bot), params.name)) {
        throw new Error(BOT_TOOL_SIGN_IN_NEEDS_UPDATE)
      }
      await finishBotToolSignIn(
        await botToolsHome(context.runtime, bot),
        params.name,
        params.address
      )
      return { finished: params.name }
    }
  }),
  defineMethod({
    // What a Connect is waiting on; read from memory and the tools file, so a client can ask often.
    name: 'bots.tools.signInStatus',
    ...sharedByBot('workspace'),
    params: BotToolTarget,
    handler: async (params, context) => {
      const bot = targetBot(params, context)
      return (
        (await ownedBotToolSignInStatus(botHomeFolder(bot), params.name)) ?? {
          status: botToolSignInStatus(bot.id, params.name)
        }
      )
    }
  })
]
