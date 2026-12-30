// `knotport bot goal …`, `finding …` and `proposal …`: what a bot keeps watching for its owner. The
// host decides what each caller may do; a goal a bot asks for waits for its owner.
import type {
  Goal,
  GoalEffectiveAutonomy,
  GoalFinding,
  GoalProposal,
  GoalSuggestion
} from '../../shared/bots/bot-goals'
import type { GoalProbe } from '../../shared/bots/bot-goal-probes'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import {
  getOptionalPositiveIntegerFlag,
  getOptionalStringFlag,
  getRepeatedStringFlag,
  getRequiredStringFlag
} from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import { callerChat } from '../automations/automation-caller-chat'
import { callBots, findBot } from './bot'
import { goalCadenceFlags, goalProbesFlag } from './bot-goal-flags'

type Flags = HandlerContext['flags']
type GoalView = Goal & { now: GoalEffectiveAutonomy; openProposals?: number }

/** The bot a read names, else the one whose chat runs it. */
async function reader({ flags, client }: HandlerContext): Promise<Record<string, unknown>> {
  const selector = getOptionalStringFlag(flags, 'bot')
  return { ...callerChat(), ...(selector ? { botId: (await findBot(client, selector)).id } : {}) }
}

function goalDraft(flags: Flags): Record<string, unknown> {
  const autonomy = getOptionalStringFlag(flags, 'autonomy')
  const cadence = goalCadenceFlags(flags)
  return {
    title: getRequiredStringFlag(flags, 'title'),
    intent: getRequiredStringFlag(flags, 'intent'),
    probes: goalProbesFlag(flags),
    allowedActions: getRepeatedStringFlag(flags, 'allow'),
    ...(autonomy ? { autonomy } : {}),
    ...(cadence ? { cadence } : {})
  }
}

function goalLine(goal: GoalView): string {
  const state =
    goal.status !== 'active'
      ? goal.status
      : goal.now.calibrating
        ? 'first week, observing'
        : goal.now.effective
  const open = goal.openProposals ? `, ${goal.openProposals} open` : ''
  return `${goal.id}  ${goal.title} (${state}${open})`
}

const suggestionLine = (entry: GoalSuggestion): string =>
  `${entry.id}  ${entry.title} (waiting for your owner’s yes)`

function formatGoalList(value: { goals: GoalView[]; suggestions: GoalSuggestion[] }): string {
  const lines = [...value.goals.map(goalLine), ...value.suggestions.map(suggestionLine)]
  return lines.length > 0 ? lines.join('\n') : 'No goals.'
}

function formatGoal(value: {
  goal: GoalView
  probes: GoalProbe[]
  proposals: GoalProposal[]
}): string {
  const { goal, probes, proposals } = value
  return [
    goalLine(goal),
    goal.intent,
    ...probes.map((probe) => `watches ${probe.adapter} ${JSON.stringify(probe.target)}`),
    ...(goal.now.chosenFrom
      ? [`${goal.autonomy} from ${new Date(goal.now.chosenFrom).toLocaleDateString()}`]
      : []),
    ...proposals.map((proposal) => `${proposal.id}  ${proposal.state}: ${proposal.title}`)
  ].join('\n')
}

const formatFindings = (value: { findings: GoalFinding[] }): string =>
  value.findings
    .map((finding) =>
      [finding.id, finding.source, finding.summary, finding.url ?? ''].filter(Boolean).join('  ')
    )
    .join('\n') || 'No findings.'

const setGoal: CommandHandler = async (context) => {
  const { flags, client, json } = context
  const goalId = getRequiredStringFlag(flags, 'id')
  const pause = flags.get('pause') === true
  const resume = flags.get('resume') === true
  if (pause && resume) {
    throw new RuntimeClientError('invalid_argument', 'Use --pause or --resume, not both')
  }
  // A cadence is stored whole, so what the flags leave out is read first.
  const { result } = await callBots<{ goal: GoalView }>(client, 'bots.goals.show', {
    ...callerChat(),
    goalId
  })
  const cadence = goalCadenceFlags(flags, result.goal.cadence)
  const allow = getRepeatedStringFlag(flags, 'allow')
  const said = Object.fromEntries(
    ['title', 'intent', 'autonomy'].flatMap((name) => {
      const value = getOptionalStringFlag(flags, name)
      return value ? [[name, value]] : []
    })
  )
  const answer = await callBots<{ suggestion?: GoalSuggestion }>(client, 'bots.goals.update', {
    ...callerChat(),
    goalId,
    patch: {
      ...said,
      ...(cadence ? { cadence } : {}),
      ...(allow.length > 0 ? { allowedActions: allow } : {}),
      ...(pause || resume ? { status: pause ? 'paused' : 'active' } : {})
    }
  })
  printResult(answer, json, () => `Asked your owner to change “${result.goal.title}”.`)
}

export const BOT_GOAL_HANDLERS: Record<string, CommandHandler> = {
  'bot goal create': async ({ flags, client, json }) => {
    const preview = getOptionalStringFlag(flags, 'preview')
    const result = await callBots<{ suggestion: GoalSuggestion }>(client, 'bots.goals.propose', {
      ...callerChat(),
      goal: goalDraft(flags),
      ...(preview ? { preview } : {})
    })
    printResult(
      result,
      json,
      ({ suggestion }) => `Proposed “${suggestion.title}”. It starts when your owner confirms it.`
    )
  },
  'bot goal suggest': async ({ flags, client, json }) => {
    const result = await callBots<{ suggestion: GoalSuggestion }>(client, 'bots.goals.suggest', {
      ...callerChat(),
      goal: goalDraft(flags),
      preview: getRequiredStringFlag(flags, 'preview')
    })
    printResult(result, json, ({ suggestion }) => `Suggested the goal “${suggestion.title}”.`)
  },
  'bot goal list': async (context) => {
    const result = await callBots<{ goals: GoalView[]; suggestions: GoalSuggestion[] }>(
      context.client,
      'bots.goals.list',
      { ...(await reader(context)), archived: context.flags.get('all') === true }
    )
    printResult(result, context.json, formatGoalList)
  },
  'bot goal show': async (context) => {
    const result = await callBots<Parameters<typeof formatGoal>[0]>(
      context.client,
      'bots.goals.show',
      { ...(await reader(context)), goalId: getRequiredStringFlag(context.flags, 'id') }
    )
    printResult(result, context.json, formatGoal)
  },
  'bot goal set': setGoal,
  'bot goal archive': async ({ flags, client, json }) => {
    const result = await callBots<{ suggestion?: GoalSuggestion }>(client, 'bots.goals.archive', {
      ...callerChat(),
      goalId: getRequiredStringFlag(flags, 'id')
    })
    printResult(result, json, () => 'Asked your owner to end this goal.')
  },
  'bot finding record': async ({ flags, client, json }) => {
    const url = getOptionalStringFlag(flags, 'url')
    const result = await callBots<{ findingId: string; created: boolean }>(
      client,
      'bots.findings.record',
      {
        ...callerChat(),
        source: getRequiredStringFlag(flags, 'source'),
        key: getRequiredStringFlag(flags, 'key'),
        summary: getRequiredStringFlag(flags, 'summary'),
        goalIds: getRepeatedStringFlag(flags, 'goal'),
        ...(url ? { url } : {})
      }
    )
    printResult(result, json, (value) =>
      value.created ? `Recorded ${value.findingId}.` : `Already known: ${value.findingId}.`
    )
  },
  'bot finding link': async ({ flags, client, json }) => {
    const cluster = getRequiredStringFlag(flags, 'cluster')
    const title = getOptionalStringFlag(flags, 'title')
    const result = await callBots<{ clusterId: string }>(client, 'bots.findings.link', {
      ...callerChat(),
      findingIds: getRepeatedStringFlag(flags, 'finding'),
      ...(cluster === 'new' ? {} : { clusterId: cluster }),
      ...(title ? { title } : {})
    })
    printResult(result, json, (value) => `Linked as ${value.clusterId}.`)
  },
  'bot finding list': async (context) => {
    const { flags } = context
    const goalId = getOptionalStringFlag(flags, 'goal')
    const clusterId = getOptionalStringFlag(flags, 'cluster')
    const limit = getOptionalPositiveIntegerFlag(flags, 'limit')
    const result = await callBots<{ findings: GoalFinding[] }>(
      context.client,
      'bots.findings.list',
      {
        ...(await reader(context)),
        ...(goalId ? { goalId } : {}),
        ...(clusterId ? { clusterId } : {}),
        ...(limit ? { limit } : {}),
        raw: flags.get('raw') === true
      }
    )
    printResult(result, context.json, formatFindings)
  },
  'bot proposal draft': async ({ flags, client, json }) => {
    const target = getOptionalStringFlag(flags, 'target')
    const assign = getOptionalStringFlag(flags, 'assign')
    const workKind = getOptionalStringFlag(flags, 'kind')
    const result = await callBots<{ proposal: GoalProposal; created: boolean }>(
      client,
      'bots.proposals.draft',
      {
        ...callerChat(),
        goalId: getRequiredStringFlag(flags, 'goal'),
        title: getRequiredStringFlag(flags, 'title'),
        why: getRequiredStringFlag(flags, 'why'),
        ask: getRequiredStringFlag(flags, 'ask'),
        actionKind: getRequiredStringFlag(flags, 'action'),
        urgency: flags.get('urgent') === true ? 'urgent' : 'digest',
        evidence: getRepeatedStringFlag(flags, 'evidence'),
        ...(target ? { target } : {}),
        ...(assign ? { assign } : {}),
        ...(workKind ? { workKind } : {})
      }
    )
    printResult(result, json, (value) =>
      value.created
        ? `Proposed ${value.proposal.id} for the next digest.`
        : `Already proposed as ${value.proposal.id}.`
    )
  },
  'bot proposal withdraw': async ({ flags, client, json }) => {
    const result = await callBots<{ withdrawn: true }>(client, 'bots.proposals.withdraw', {
      ...callerChat(),
      proposalId: getRequiredStringFlag(flags, 'id'),
      reason: getRequiredStringFlag(flags, 'reason')
    })
    printResult(result, json, () => 'Withdrawn.')
  }
}
