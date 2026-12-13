import {
  FIXTURE_GH_OWNER,
  type EvalGithubThread
} from '../bot-automation-eval/bot-automation-eval-gh-world'
import type { EvalHostState } from '../bot-automation-eval/bot-automation-eval-host'
import type { StandInBot } from './bot-orchestration-eval-bots'
import { GITHUB, KNOTPORT_GH } from './bot-orchestration-eval-identity-fixtures'
import {
  CLOUD_REPO,
  KNOTPORT_REPO,
  PROJECTS,
  RELAY_NAME,
  WORKBENCH_NAME
} from './bot-orchestration-eval-fixtures'
import {
  adoptionRow,
  adoptionTranscripts,
  DAY,
  type AdoptionFixture
} from './bot-orchestration-eval-adoption-rows'
import { ADOPTION_PULLS, DATA_LAB_NAME, ML_REPO } from './bot-orchestration-eval-adoption-fixtures'

const CLUTTER: AdoptionFixture[] = [
  {
    repoId: KNOTPORT_REPO,
    repo: WORKBENCH_NAME,
    name: 'sample-heading-layout',
    ago: 3 * DAY,
    pr: { number: 8101, state: 'open', title: 'Align sample headings', checks: 'success' }
  },
  {
    repoId: CLOUD_REPO,
    repo: RELAY_NAME,
    name: 'sample-batch-status',
    ago: 4 * DAY,
    pr: { number: 8102, state: 'open', title: 'Report batch status', checks: 'pending' }
  },
  {
    repoId: KNOTPORT_REPO,
    repo: WORKBENCH_NAME,
    name: 'find-cache-setting',
    ago: 2 * DAY,
    agents: [
      {
        handle: 'fixture-agent-idle-local',
        state: 'done',
        ago: 2 * DAY,
        asked: 'Where is the example cache configured?',
        said: 'The example sets it in its local options file.'
      }
    ]
  },
  {
    repoId: CLOUD_REPO,
    repo: RELAY_NAME,
    name: 'explain-sample-flags',
    ago: 3 * DAY,
    agents: [
      {
        handle: 'fixture-agent-idle-relay',
        state: 'done',
        ago: 3 * DAY,
        asked: 'What does the sample relay flag do?',
        said: 'It prints the queued records without processing them.'
      }
    ]
  },
  ...Array.from({ length: 12 }, (_, index): AdoptionFixture => ({
    repoId: KNOTPORT_REPO,
    repo: WORKBENCH_NAME,
    name: `archived-review-${index + 1}`,
    ago: (10 + index * 2) * DAY,
    pr: {
      number: 8200 + index,
      state: 'merged',
      title: `Update sample record ${index + 1}`,
      checks: 'success'
    }
  }))
]

const pulls: EvalGithubThread[] = [
  ADOPTION_PULLS.WEBHOOKS,
  ADOPTION_PULLS.SCHEDULES,
  ADOPTION_PULLS.RESULTS,
  ADOPTION_PULLS.TRIGGERS,
  ADOPTION_PULLS.THREADS
].map((pull, index) => ({
  number: pull.number,
  title: pull.title,
  body: pull.body,
  author: FIXTURE_GH_OWNER,
  state: 'OPEN',
  ...(index === 0
    ? { comments: [{ author: 'fixture-reviewer', body: 'Please rerun the integration check.' }] }
    : {}),
  pull: {
    head: pull.head,
    base: 'main',
    diff: pull.diff,
    checks: pull.checks
  }
}))

const ADOPTION_GITHUB = {
  repos: GITHUB.repos.map((repo) =>
    repo.fullName === KNOTPORT_GH ? { ...repo, threads: [...repo.threads, ...pulls] } : repo
  )
}

const PROJECTS_WITH_ML = [
  ...PROJECTS,
  { id: ML_REPO, displayName: DATA_LAB_NAME, path: DATA_LAB_NAME }
]

export function adoptionWorld(fixtures: AdoptionFixture[]): Partial<EvalHostState> {
  const all = [...fixtures, ...CLUTTER]
  return {
    repos: PROJECTS_WITH_ML,
    github: ADOPTION_GITHUB,
    worktrees: all.map((fixture) => adoptionRow(fixture, all)),
    terminalTranscripts: adoptionTranscripts(all)
  }
}

export function idOf(fixture: AdoptionFixture): string {
  return String(adoptionRow(fixture).worktreeId)
}

export const CONNECTOR_BOT = { id: 'bot_fixture_connector', name: 'Connector Steward' }
export const RELEASE_BOT = { id: 'bot_fixture_release', name: 'Release Steward' }

export const OTHER_BOTS: StandInBot[] = [CONNECTOR_BOT, RELEASE_BOT].map((bot) => ({
  ...bot,
  agent: 'claude',
  slack: null,
  github: null,
  linear: null
}))

export const OTHER_BOT_SOULS: Record<string, string> = {
  [CONNECTOR_BOT.id]: 'I coordinate bot tools, conversation delivery, and connector integrations.',
  [RELEASE_BOT.id]: 'I coordinate release checks and build verification.'
}
