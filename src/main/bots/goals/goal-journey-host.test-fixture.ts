// The edges of a host that whole goal journeys run against: what GitHub, Linear and Slack answer,
// the computer's power and load, and what the bot's agent replies. Everything between them is real.
import { vi } from 'vitest'
import type { Bot } from '../../../shared/bot-types'
import type { ResourceTelemetrySnapshot } from '../../../shared/orchestration/resource-telemetry'
import type { GitHubConditionalRead } from '../../github/api/github-rest-revalidation'
import type { LookUsageLimit } from '../bot-background-run-history'
import type { BotTurnEnd } from '../bot-run-turn-watch'

export { checkFailed, pullOpened } from './goal-journey-github.test-fixture'

/** One background run as its agent got it. */
export type JourneyRun = {
  botId: string
  agent: string
  sessionId: string
  title: string
  text: string
  /** The worktree it was started in; undefined when it only reads. */
  worktree?: string
}
export type JourneyReply = string | { usageLimit: LookUsageLimit }

type SlackMessage = { ref: string; text: string; at: number; author: string }
type LinearIssue = { identifier: string; title: string; createdAt: string; updatedAt: string }

const { edges } = vi.hoisted(() => ({
  edges: {
    /** Rows by `owner/repo/pulls`, `…/issues` and `…/checks`, newest last. */
    github: new Map<string, Record<string, unknown>[]>(),
    linear: new Array<unknown>(),
    slack: new Map<string, unknown[]>(),
    /** Reads of a source, and how many of them found nothing changed. */
    reads: { all: 0, unchanged: 0 },
    githubWrites: new Array<string[]>(),
    /** What GitHub says of one run, job or issue, by what is asked; it knows of no other. */
    githubAnswers: new Map<string, unknown>(),
    power: { source: 'ac', thermal: 'nominal', awake: true },
    runs: new Array<unknown>(),
    ends: new Map<string, unknown>(),
    limits: new Map<string, unknown>(),
    reply: (_run: unknown): unknown => '',
    /** Cards Knotport wrote in chats, and whether a chat takes one now. */
    cards: new Array<{
      sessionId: string | undefined
      body: Record<string, unknown>
      /** The id one kept once was given. */
      messageId?: string
    }>(),
    chatsTake: true,
    /** The Home Chat of a bot that has another than its first, or none. */
    homes: new Map<string, string | null>(),
    /** What happens while a bot's Home Chat is made ready. */
    homeOpened: async (): Promise<void> => {}
  }
}))

export const journeyEdges = edges

export function resetJourneyEdges(): void {
  edges.github.clear()
  edges.linear.length = 0
  edges.slack.clear()
  edges.reads = { all: 0, unchanged: 0 }
  edges.githubWrites.length = 0
  edges.githubAnswers.clear()
  edges.power = { source: 'ac', thermal: 'nominal', awake: true }
  edges.runs.length = 0
  edges.ends.clear()
  edges.limits.clear()
  edges.cards.length = 0
  edges.chatsTake = true
  edges.homes.clear()
  edges.homeOpened = async () => {}
  edges.reply = () => 'NO_REPLY'
}

export const slackSays = (channel: string, message: SlackMessage): void => {
  edges.slack.set(channel, [...(edges.slack.get(channel) ?? []), message])
}
export const linearHas = (issue: LinearIssue): void => {
  edges.linear.push({ ...issue, url: `https://linear.app/acme/issue/${issue.identifier}` })
}

const read = <T>(value: T, unchanged = false): T => {
  edges.reads.all += 1
  edges.reads.unchanged += unchanged ? 1 : 0
  return value
}

vi.mock('../../github/api/github-rest-revalidation', async (original) => ({
  ...(await original<object>()),
  readGitHubRestIfChanged: async (
    { owner, repo }: { owner: string; repo: string },
    endpoint: string,
    _options: unknown,
    etag: string | null
  ): Promise<GitHubConditionalRead> => {
    const what = /\/(pulls|issues)\?/.exec(endpoint)?.[1] ?? 'checks'
    const rows = edges.github.get(`${owner}/${repo}/${what}`) ?? []
    const current = `"${what}-${rows.length}"`
    return etag === current
      ? read({ notModified: true, etag: current }, true)
      : read({
          notModified: false,
          etag: current,
          body: JSON.stringify(what === 'checks' ? { check_runs: rows } : rows.toReversed())
        })
  }
}))

vi.mock('../../linear/issues/mcp-issue-list', async (original) => ({
  ...(await original<object>()),
  listMcpIssues: async ({ updatedAt }: { updatedAt?: string }) => {
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only linearHas fills this list.
    const issues = (edges.linear as LinearIssue[]).filter(
      (issue) => Date.parse(issue.updatedAt) >= Date.parse(updatedAt ?? '1970-01-01')
    )
    return read({ issues: issues.toReversed() }, issues.length === 0)
  }
}))

vi.mock('../../connector-cloud/connector-actions', async (original) => ({
  ...(await original<object>()),
  postConnectorAction: async (_cloud: unknown, { ref }: { ref: string }) =>
    read({ ok: true, value: { ok: true, result: { messages: edges.slack.get(ref) ?? [] } } })
}))

vi.mock('../../git/command-runner/hosted-cli/gh-exec-file', async (original) => ({
  ...(await original<object>()),
  ghExecFileAsync: async (args: string[]) => {
    const asked = githubRead(args)
    if (asked !== null && !edges.githubAnswers.has(asked)) {
      throw new Error(`HTTP 404: ${asked}`)
    }
    edges.githubWrites.push(...(asked === null ? [args] : []))
    const stdout = asked === null ? '' : JSON.stringify(edges.githubAnswers.get(asked))
    return { stdout, stderr: '' }
  }
}))

/** What a `gh` call only reads: "acme/api/runs/7", or the REST path without its query. */
function githubRead(args: readonly string[]): string | null {
  if (args[0] === 'run' && args[1] === 'view') {
    return `${args[args.indexOf('--repo') + 1]}/runs/${args[2]}`
  }
  return args[0] === 'api' && args.length === 2 ? args[1]!.replace(/^repos\/|\?.*$/g, '') : null
}

vi.mock('../../native-backend/resource-telemetry', async (original) => ({
  ...(await original<object>()),
  ResourceTelemetryClient: class {
    snapshot = async () => ({
      v: 1,
      seq: 1,
      source: 'native',
      sampledAtMs: Date.now(),
      stale: false,
      host: {
        cpuBusyPct: 20,
        foregroundHeadroomPct: 80,
        ramTotalMiB: 32_768,
        ramUsedMiB: 8192,
        swapUsedMiB: 0,
        memoryPressure: 'normal',
        diskFreeGiB: 100,
        diskTotalGiB: 500
      } satisfies ResourceTelemetrySnapshot['host'],
      power: {
        source: edges.power.source,
        chargePct: 80,
        remainingMinutes: null,
        lowPowerMode: false,
        thermal: edges.power.thermal,
        policyMode: 'normal'
      }
    })
  }
}))

vi.mock('../bot-background-run-power', async (original) => ({
  ...(await original<object>()),
  systemBackgroundRunPower: () => ({
    settled: () => edges.power.awake,
    checkFullWake: async () => edges.power.awake,
    suspends: () => 0,
    epoch: () => 0,
    awakeNow: () => Date.now(),
    wallNow: () => Date.now(),
    holdAwake: () => () => {}
  })
}))

type Gates = { beforeFirstMessage: () => Promise<void>; beforeDelivery: () => boolean }

/** The agent takes its message through the run's own gates, then ends its turn with its reply. */
async function agentRuns(run: JourneyRun, gates: Gates) {
  await gates.beforeFirstMessage()
  const send = { sessionId: run.sessionId, clientMessageId: 'm1', fingerprint: 'f1' }
  if (!gates.beforeDelivery()) {
    return send
  }
  edges.runs.push(run)
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: tests set replies through JourneyReply.
  const reply = (await edges.reply(run)) as JourneyReply
  if (typeof reply === 'string') {
    edges.ends.set(run.sessionId, { outcome: 'success', message: reply })
  } else {
    edges.ends.set(run.sessionId, { outcome: 'failure', message: '' })
    edges.limits.set(run.sessionId, reply.usageLimit)
  }
  return send
}

vi.mock('../bot-automation-sessions', async (original) => ({
  ...(await original<object>()),
  botTurns: { running: () => false, stop: async () => ({ outcome: 'accepted' }) },
  runtimeBotAutomationSessions: () => ({
    startConversation: (
      bot: Bot,
      run: { sessionId: string; title: string; text: string } & Gates
    ) => {
      const { sessionId, title, text } = run
      return agentRuns({ botId: bot.id, agent: bot.agent, sessionId, title, text }, run)
    },
    release: async () => {}
  })
}))

vi.mock('../start-bot-session', async (original) => ({
  ...(await original<object>()),
  startBotSession: (
    _runtime: unknown,
    bot: Bot,
    run: {
      sessionId: string
      userConversationName: string
      message: { text: string }
      worktree?: string
    } & Gates
  ) => {
    const { sessionId, userConversationName: title, message, worktree } = run
    const at = worktree ? { worktree } : {}
    const { text } = message
    return agentRuns({ botId: bot.id, agent: bot.agent, sessionId, title, text, ...at }, run)
  }
}))

vi.mock('../bot-run-turn-watch', async (original) => ({
  ...(await original<object>()),
  watchBotTurnEnds: () => ({
    next: async ({ sessionId }: { sessionId: string }) =>
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: agentRuns stores each end in this shape.
      edges.ends.get(sessionId) as BotTurnEnd,
    dispose: () => {}
  })
}))

vi.mock('../bot-structured-host', async (original) => ({
  ...(await original<object>()),
  requireStructuredHost: async () => ({
    deps: { store: { getRecord: () => undefined } },
    journalReads: async (sessionId: string) => ({
      usageLimitCut: async () => edges.limits.get(sessionId) ?? null
    })
  })
}))

vi.mock('../bot-chat-status-line', async (original) => ({
  ...(await original<object>()),
  writeInChat: (sessionId: string | undefined, body: Record<string, unknown>) => {
    edges.cards.push({ sessionId, body })
  },
  writeOnceInChat: async (
    sessionId: string | undefined,
    body: Record<string, unknown>,
    messageId: string
  ) => {
    if (edges.chatsTake) {
      edges.cards.push({ sessionId, body, messageId })
    }
    return edges.chatsTake
  }
}))

// Each bot has one chat, its Home Chat, which takes its mail.
const homeOf = async (_runtime: unknown, bot: Bot) => edges.homes.get(bot.id) ?? `home-${bot.id}`
vi.mock('../bot-mail-chat', () => ({
  botHomeMailSession: async (runtime: unknown, bot: Bot) => {
    const home = await homeOf(runtime, bot)
    await edges.homeOpened()
    return home
  },
  botMailSession: homeOf,
  botCheckBackMailSession: homeOf,
  openBotMailSession: homeOf,
  botMailSessionStillCurrent: () => true,
  botHomeMailSessionNow: (_runtime: unknown, bot: Bot) =>
    edges.homes.has(bot.id) ? edges.homes.get(bot.id) : `home-${bot.id}`
}))
vi.mock('../bot-group-runtime', async (original) => ({
  ...(await original<object>()),
  isPeopleBotSession: () => false
}))
vi.mock('../bot-session-tabs', async (original) => ({
  ...(await original<object>()),
  botOfSession: (bots: { list: () => Bot[] }, sessionId: string) =>
    bots.list().find((bot) => sessionId === `home-${bot.id}`) ?? null
}))

/** What one triage prompt lists, by the short names its answer cites. */
export function promptFindings(text: string): { finding: string; goals: string[]; text: string }[] {
  return text.split('\n').flatMap((line) => {
    if (!line.startsWith('{"finding":')) {
      return []
    }
    const { finding, goals, text: said } = JSON.parse(line)
    return [{ finding, goals, text: said }]
  })
}

/** An agent that proposes one thing for every group of findings it is handed. */
export function proposesEach(
  over: Record<string, unknown> = {}
): (run: { text: string }) => string {
  return ({ text }) => {
    const found = promptFindings(text)
    return found.length === 0
      ? 'NO_REPLY'
      : JSON.stringify({
          proposals: found.slice(0, 5).map(({ finding, goals, text: said }) => ({
            goal: goals[0],
            title: `Look at ${said}`.slice(0, 80),
            why: `${said} is new.`,
            ask: `Look into ${said}`,
            evidence: [finding],
            ...over
          }))
        })
  }
}
