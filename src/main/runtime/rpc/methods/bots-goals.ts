// Goals over RPC: a bot asks for one, its owner confirms, changes or ends it. Nothing a bot sends
// here takes effect until its owner says yes.
import {
  BotGoalArchive,
  BotGoalConfirm,
  BotGoalList,
  BotGoalPropose,
  BotGoalRefreshSuggestions,
  BotGoalShow,
  BotGoalSuggest,
  BotGoalSuggestionAct,
  BotGoalUpdate
} from '../../../../shared/rpc-contract/bots-goals-params'
import { goalConfirmBody, goalSuggestedBody } from '../../../../shared/bots/bot-goal-cards'
import { goalDigestNextAt } from '../../../../shared/bots/bot-goal-cadence'
import type { BotGoalDetail, BotGoalsNamedRead } from '../../../../shared/bots/bot-goal-views'
import { writeInChat } from '../../../bots/bot-chat-status-line'
import { upNextState } from '../../../bots/bot-look-around-state'
import { goalTriageRetryAt } from '../../../bots/goals/goal-triage-admission'
import { runtimeGoals } from '../../../bots/goals/goals-runtime'
import { defineMethod } from '../core'
import { goalOwner, goalReader, goalWriter, readsOthersWork } from './bots-goals-caller'
import { accepted, assertOpenDraft, change, confirm, goalOf } from './bots-goals-changes'
import { BOT_GOAL_FINDING_METHODS } from './bots-goals-findings'
import { BOT_GOAL_PLAN_METHODS } from './bots-goals-plans'
import { goalView, probeView, proposalViews } from './bots-goals-views'

const OPEN_STATES = ['candidate', 'queued', 'presented'] as const
const SHOWN_PROPOSALS = 50
/** One failed run is retried soon enough to go unsaid; from here on the owner is told. */
const FAILURES_TOLD = 2

export const BOT_GOAL_METHODS = [
  defineMethod({
    name: 'bots.goals.propose',
    permission: 'workspace',
    share: 'not-shared',
    params: BotGoalPropose,
    handler: async ({ callerSessionId, goal, preview }, context) => {
      const { bot, sessionId } = goalWriter(callerSessionId, context, true)
      assertOpenDraft(goal)
      const { suggestion, created } = accepted(
        await context.runtime.goals.suggestGoal(bot.id, {
          title: goal.title,
          intent: goal.intent,
          preview: preview ?? '',
          draft: { kind: 'create', goal },
          origin: 'chat'
        })
      )
      if (created) {
        writeInChat(
          sessionId,
          goalConfirmBody({ botId: bot.id, suggestionId: suggestion.id, title: suggestion.title }),
          'goal-card'
        )
        runtimeGoals(context.runtime).changed(bot.id)
      }
      return { suggestion }
    }
  }),
  defineMethod({
    name: 'bots.goals.suggest',
    permission: 'workspace',
    share: 'not-shared',
    params: BotGoalSuggest,
    handler: async ({ callerSessionId, goal, preview }, context) => {
      const { bot, run } = goalWriter(callerSessionId, context)
      assertOpenDraft(goal)
      const { suggestion, created } = accepted(
        await context.runtime.goals.suggestGoal(bot.id, {
          title: goal.title,
          intent: goal.intent,
          preview,
          draft: { kind: 'create', goal },
          origin: run ? 'shelf' : 'pattern'
        })
      )
      // The shelf holds what a run suggests; only something seen to repeat is said in the chat.
      if (created && suggestion.origin === 'pattern') {
        writeInChat(
          bot.chatSessionId ?? undefined,
          goalSuggestedBody({
            botId: bot.id,
            suggestionId: suggestion.id,
            title: suggestion.title,
            preview: suggestion.preview
          }),
          'goal-card'
        )
      }
      runtimeGoals(context.runtime).changed(bot.id)
      return { suggestion }
    }
  }),
  defineMethod({
    name: 'bots.goals.confirm',
    permission: 'workspace',
    share: 'not-shared',
    params: BotGoalConfirm,
    handler: confirm
  }),
  defineMethod({
    name: 'bots.goals.dismissSuggestion',
    permission: 'workspace',
    share: 'not-shared',
    params: BotGoalSuggestionAct,
    handler: async (params, context) => {
      const { bot, device } = goalOwner(context, params.botId)
      accepted(
        await context.runtime.goals.dismissSuggestion(bot.id, params.suggestionId, {
          kind: 'owner',
          device
        })
      )
      runtimeGoals(context.runtime).changed(bot.id)
      return { dismissed: true }
    }
  }),
  defineMethod({
    name: 'bots.goals.refreshSuggestions',
    permission: 'workspace',
    share: 'not-shared',
    params: BotGoalRefreshSuggestions,
    // A run takes minutes: its suggestions arrive as a change to the bot's goals.
    handler: async (params, context) => {
      const { bot } = goalOwner(context, params.botId)
      const engine = runtimeGoals(context.runtime)
      if (engine.triage.isRunning(bot.id)) {
        return { started: false, reason: 'running' }
      }
      const reason = await engine.triage.refusesSuggesting(bot)
      if (reason) {
        return { started: false, reason }
      }
      void engine
        .suggest(bot)
        .catch((error: unknown) => console.warn('[goals] suggesting goals failed', error))
      return { started: true }
    }
  }),
  defineMethod({
    name: 'bots.goals.list',
    permission: 'workspace',
    share: 'not-shared',
    params: BotGoalList,
    handler: async (params, context): Promise<BotGoalsNamedRead> => {
      const bot = goalReader(params, context)
      const { goals, lookAround } = context.runtime
      const asked = params.suggestionIds
      const [all, suggestions, probes, open, record, named] = await Promise.all([
        goals.goals(bot.id, params.archived === true || asked !== undefined),
        goals.listSuggestions(bot.id),
        goals.probes(bot.id),
        goals.listProposals(bot.id, { states: OPEN_STATES, limit: 500 }),
        goals.triageRecord(bot.id),
        Promise.all((asked ?? []).map((id) => goals.suggestion(bot.id, id)))
      ])
      const now = Date.now()
      const kept = params.archived ? all : all.filter(({ status }) => status !== 'archived')
      const retryAt = record.failures >= FAILURES_TOLD ? goalTriageRetryAt(record) : null
      return {
        goals: kept.map((goal) => {
          const own = open.filter((proposal) => proposal.goalId === goal.id)
          const read = probes.flatMap((probe) => (probe.goalId === goal.id ? [probe.polledAt] : []))
          return {
            ...goalView(goal, now),
            openProposals: own.length,
            presentedProposals: own.filter(({ state }) => state === 'presented').length,
            checkedAt:
              goal.kind === 'default'
                ? (upNextState(lookAround.get(bot.id), undefined).lastLookedAt ?? null)
                : read.length > 0
                  ? Math.max(...read)
                  : null
          }
        }),
        suggestions,
        nextDigestAt: goalDigestNextAt(
          kept.flatMap((goal) => (goal.status === 'active' ? [goal.cadence] : [])),
          now
        ),
        ...(retryAt === null ? {} : { trouble: { retryAt } }),
        ...(asked
          ? {
              named: named.flatMap((entry) => (entry ? [entry] : [])),
              namedGoals: all.flatMap(({ id, title, status, origin: { ref } }) =>
                ref !== undefined && asked.includes(ref)
                  ? [{ suggestionId: ref, id, title, status }]
                  : []
              )
            }
          : {})
      }
    }
  }),
  defineMethod({
    name: 'bots.goals.show',
    permission: 'workspace',
    share: 'not-shared',
    params: BotGoalShow,
    handler: async (params, context): Promise<BotGoalDetail> => {
      const { runtime } = context
      const bot = goalReader(params, context)
      const goal = await goalOf(runtime, bot, params.goalId)
      const [probes, proposals, runs] = await Promise.all([
        runtime.goals.probes(bot.id, goal.id),
        runtime.goals.listProposals(bot.id, { goalId: goal.id, limit: SHOWN_PROPOSALS }),
        runtimeGoals(runtime).runsToday(bot.id)
      ])
      return {
        goal: goalView(goal, Date.now()),
        probes: probes.map(probeView),
        proposals: await proposalViews(
          runtime,
          proposals,
          readsOthersWork(params.callerSessionId, context)
        ),
        runsToday: runs
      }
    }
  }),
  defineMethod({
    name: 'bots.goals.update',
    permission: 'workspace',
    share: 'not-shared',
    params: BotGoalUpdate,
    handler: change
  }),
  defineMethod({
    name: 'bots.goals.archive',
    permission: 'workspace',
    share: 'not-shared',
    params: BotGoalArchive,
    handler: (params, context) => change({ ...params, patch: { status: 'archived' } }, context)
  }),
  ...BOT_GOAL_FINDING_METHODS,
  ...BOT_GOAL_PLAN_METHODS
]
