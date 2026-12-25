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
import { noteInChat } from '../../../bots/bot-chat-status-line'
import { runtimeGoals } from '../../../bots/goals/goals-runtime'
import { defineMethod } from '../core'
import { goalOwner, goalReader, goalWriter } from './bots-goals-caller'
import { accepted, assertOpenDraft, change, confirm, goalOf } from './bots-goals-changes'
import { BOT_GOAL_FINDING_METHODS } from './bots-goals-findings'
import { goalView, probeView, proposalView } from './bots-goals-views'

const OPEN_STATES = ['candidate', 'queued', 'presented'] as const
const SHOWN_PROPOSALS = 50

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
        noteInChat(sessionId, `Proposed the goal “${goal.title}”. It starts when you confirm it.`)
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
      const { suggestion } = accepted(
        await context.runtime.goals.suggestGoal(bot.id, {
          title: goal.title,
          intent: goal.intent,
          preview,
          draft: { kind: 'create', goal },
          origin: run ? 'shelf' : 'pattern'
        })
      )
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
    handler: async (params, context) => {
      const bot = goalReader(params, context)
      const { goals } = context.runtime
      const [kept, suggestions, open] = await Promise.all([
        goals.goals(bot.id, params.archived ?? false),
        goals.listSuggestions(bot.id),
        goals.listProposals(bot.id, { states: OPEN_STATES, limit: 500 })
      ])
      const now = Date.now()
      return {
        goals: kept.map((goal) => ({
          ...goalView(goal, now),
          openProposals: open.filter((proposal) => proposal.goalId === goal.id).length
        })),
        suggestions
      }
    }
  }),
  defineMethod({
    name: 'bots.goals.show',
    permission: 'workspace',
    share: 'not-shared',
    params: BotGoalShow,
    handler: async (params, context) => {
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
        proposals: proposals.map(proposalView),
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
  ...BOT_GOAL_FINDING_METHODS
]
