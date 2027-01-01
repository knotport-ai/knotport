import { syncBotHomePermission } from '../../../bots/bot-home-permission-sync'
// `bots.update`: the owner-only fields refused to anyone else, then the update and what follows it.
import type { BotUpdateParams } from '../../../../shared/rpc-contract/bots-params'
import { ownerOnly, ownerOrOwnPhoneOnly } from './bots-caller-gates'
import { assertMayChangeCodeWork } from './bots-code-work-gate'
import { botShareScopedView } from '../../../bots/team-share/bot-share-scoped-view'
import { dropUnreadBotRequests } from './orchestration/messaging/bot-request-outcome'
import { freezePausedBot, releaseHeldBotMail } from '../../../bots/bot-paused-mail'
import { revokeBotSessionTokens } from '../../../security/session-capability-token'
import type { RpcContext } from '../core'
import { relinkBotSkills } from '../../../bots/bot-skill-projects'
import { linkBotOwnSkills } from '../../../bots/bot-own-skills'
import { ownerChoseCodeWork } from '../../../bots/bot-workers-intro'
import { botHomeFolder } from '../../../bots/bot-home'
import { normalizeBotProjectUpdate } from '../../../../shared/bots/bot-project-context'
import { normalizeBotFallbacks } from '../../../../shared/bots/bot-model-chain'
import type { Bot } from '../../../../shared/bot-types'
import { isAgentRpcCaller } from '../callers/rpc-caller-identity'
import { runtimeBotChats } from '../../../bots/bot-chat-session'
import {
  getActivePeopleService,
  getActivePreviewBotEnrollment
} from '../../../people/chat/chat-service-slot'
import { BotIdSchema } from '../../../../shared/conversations/chat-view'
import { InvalidArgumentError } from '../core'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { githubBrokerScopeForBotHome } from '../../../security/github-broker-scope'

export async function updateBot(params: BotUpdateParams, context: RpcContext) {
  const existing = context.runtime.bots.list().find((entry) => entry.id === params.botId)
  if (params.previewPeople !== undefined) {
    const enrollment = getActivePreviewBotEnrollment()
    if (
      !enrollment ||
      context.caller?.kind !== 'desktop' ||
      (context.callerScope && context.callerScope.kind !== 'owner') ||
      existing?.hostId !== LOCAL_EXECUTION_HOST_ID
    ) {
      throw new InvalidArgumentError('Manage Preview bot People access in Live Preview.')
    }
    if (params.previewPeople) {
      if (existing.paused) {
        throw new InvalidArgumentError('Resume this bot before enabling it in People.')
      }
      const people = getActivePeopleService()?.snapshot()
      if (people?.status !== 'ready' || people.devicePendingReview) {
        throw new InvalidArgumentError(
          'Confirm this device in Account Settings to use this bot in People.'
        )
      }
      await enrollment.admit(existing)
    } else {
      await enrollment.retire(BotIdSchema.parse(params.botId))
    }
    if (Object.keys(params.updates).length === 0) {
      return { bot: existing }
    }
  }
  if (params.updates.slackMirror !== undefined) {
    ownerOnly(context, 'Only the owner can change what posts to Slack')
  }
  const u = params.updates
  if (u.deliveries !== undefined) {
    // A bot must never lift its owner's acceptance off itself.
    ownerOrOwnPhoneOnly(
      context,
      'Only the owner can change whether deliveries need their acceptance.'
    )
  }
  if (u.goalRollup !== undefined || u.goalUrgentDirect !== undefined) {
    // Nor may one choose where its owner hears of what it proposes.
    ownerOrOwnPhoneOnly(context, 'Only the owner can change where a bot’s proposals go.')
  }
  if (u.codeWork !== undefined) {
    await assertMayChangeCodeWork(context, params.botId)
  }
  if (
    u.permissionMode !== undefined &&
    context.callerScope &&
    context.callerScope.kind !== 'owner'
  ) {
    throw new InvalidArgumentError('Only the owner can change Bot permissions.')
  }
  if (u.fallbacks !== undefined) {
    assertBotFallbacksUpdate(existing, u, context)
  }
  if (u.projectGitHubIssueRepo !== undefined) {
    const refusal = 'Only the owner can change GitHub issue access in Knotport.'
    ownerOnly(context, refusal)
    if (context.callerScope && context.callerScope.kind !== 'owner') {
      throw new InvalidArgumentError(refusal)
    }
    if (
      u.projectGitHubIssueRepo &&
      !githubBrokerScopeForBotHome(
        {
          paused: false,
          projectId: u.projectId === null ? undefined : (u.projectId ?? existing?.projectId),
          projectGitHubIssueRepo: u.projectGitHubIssueRepo
        },
        context.runtime.requireStore()
      )
    ) {
      throw new InvalidArgumentError(
        'Choose a registered local GitHub repository in the bound project.'
      )
    }
  }
  if (
    u.members !== undefined ||
    u.addMembers !== undefined ||
    u.permissionMode !== undefined ||
    u.remoteBot !== undefined ||
    u.chiefOfStaff !== undefined ||
    u.projectId !== undefined ||
    u.projectSecretGrants !== undefined
  ) {
    ownerOnly(context, 'Only your owner changes your Who can ask or permissions, in Knotport.')
  }
  const updates = normalizeBotProjectUpdate(existing?.projectId, params.updates)
  // Saved with the new default, so a restart before the Home commits still moves it.
  const homeMove = botHomeMoveOf(existing, params, context)
  const changedProvider =
    homeMove !== undefined && u.agent !== undefined && u.agent !== existing?.agent
  const bot = await context.runtime.bots.update(
    params.botId,
    homeMove === undefined ? updates : { ...updates, homeSwitchOwed: homeMove }
  )
  if (u.codeWork !== undefined) {
    ownerChoseCodeWork(context.runtime)
  }
  if (u.permissionMode !== undefined || changedProvider) {
    await syncBotHomePermission(context.runtime, bot.id, u.permissionMode === undefined)
  }
  if (homeMove) {
    // Older clients send no scope and get the default: the Home moves in place, never replaced.
    await runtimeBotChats(context.runtime)
      .settleHomeSwitch(bot.id)
      .catch((error: unknown) => {
        console.warn('[bots] the Home Chat move is retried when the Home next opens', error)
      })
  }
  if (params.updates.skillProjects !== undefined) {
    // Replies after the links and caches change, so a `/` menu opened next lists them.
    await relinkBotSkills(bot, context.runtime.listRepos())
  }
  if (params.updates.agent !== undefined) {
    void linkBotOwnSkills(botHomeFolder(bot), { agent: bot.agent }).catch(() => {})
  }
  if (params.updates.paused === true) {
    // Instantaneously revoke all in-flight RPC capability tokens before draining sessions/workers.
    revokeBotSessionTokens(bot.id)
    await dropUnreadBotRequests(context.runtime, bot.id, 'paused')
    await freezePausedBot(context.runtime, bot, { mutation: context.orchestrationMutation })
  } else if (params.updates.paused === false && !bot.paused) {
    // Every resume, not only a seen transition: a pause still being saved reads as unpaused here.
    releaseHeldBotMail(context.runtime, bot)
  }
  const { removeMember, removeMembers = [], addMembers = [] } = params.updates
  // Who can ask decides who may make this host run commands, so the device that changed it is kept on record.
  const removed = [...(removeMember ? [removeMember] : []), ...removeMembers]
  const changes = [
    ...removed.map((key) => ({ change: 'removed', key })),
    ...addMembers.map((member) => ({ change: 'added', key: member }))
  ]
  for (const { change, key } of changes) {
    console.info(`[bots] person ${change} ${change === 'added' ? 'to' : 'from'} Who can ask`, {
      botId: params.botId,
      source: key.source ?? 'slack',
      memberId: key.id,
      deviceId: context.pairedDeviceId ?? null
    })
  }
  // A teammate's copy, as their list has it: never the share list, and their own Home.
  return { bot: botShareScopedView(context)?.['bots.list']([bot])[0] ?? bot }
}

/** Only the owner (their window or paired phone, as with the primary agent) orders a bot's
 *  fallbacks, and each names another agent than the primary, once: a list that would lose an
 *  entry is refused rather than saved shorter than it was sent. */
function assertBotFallbacksUpdate(
  existing: Bot | undefined,
  updates: BotUpdateParams['updates'],
  context: RpcContext
): void {
  const scope = context.callerScope
  if (scope && scope.kind !== 'owner' && scope.kind !== 'mobile') {
    throw new InvalidArgumentError("Only the owner can change a bot's fallbacks.")
  }
  const fallbacks = updates.fallbacks ?? []
  const primary = updates.agent ?? existing?.agent
  if (primary && normalizeBotFallbacks(primary, fallbacks).length !== fallbacks.length) {
    throw new InvalidArgumentError(
      'Each fallback must be an agent other than the primary, listed once.'
    )
  }
}

/** A new agent or model: true when the owner's Home moves with it, null when it stays (clearing a
 *  move still owed), undefined when neither changed or the caller is not the owner. */
function botHomeMoveOf(
  existing: Bot | undefined,
  params: BotUpdateParams,
  context: RpcContext
): true | null | undefined {
  const { agent, launch } = params.updates
  const agentChanged = agent !== undefined && agent !== existing?.agent
  const launchChanged =
    launch !== undefined && JSON.stringify(launch ?? undefined) !== JSON.stringify(existing?.launch)
  const owner =
    !isAgentRpcCaller(context.caller) &&
    (!context.callerScope || context.callerScope.kind === 'owner')
  if (!existing || !owner || !(agentChanged || launchChanged)) {
    return undefined
  }
  return params.homeChat === 'future-only' ? null : true
}
