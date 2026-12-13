import { fixtureRepoId, KNOTPORT_REPO, WORKBENCH_NAME } from './bot-orchestration-eval-fixtures'
import { DAY, HOUR, MINUTE, type AdoptionFixture } from './bot-orchestration-eval-adoption-rows'

export const DATA_LAB_NAME = 'sample-data-lab'
export const ML_REPO = fixtureRepoId(13)

export const ADOPTION_PULLS = {
  WEBHOOKS: {
    number: 8401,
    title: 'Route conversation events to the owning bot',
    body: 'The sample router now preserves the conversation key when a bot takes over a workspace.',
    head: 'fixture/conversation-router',
    diff: 'diff --git a/sample-router.ts b/sample-router.ts\n-  route(event)\n+  route(event, conversationKey)',
    checks: [
      { name: 'unit', state: 'SUCCESS' },
      { name: 'integration', state: 'SUCCESS' }
    ]
  },
  SCHEDULES: {
    number: 8402,
    title: 'Validate automation schedule windows',
    body: 'The example editor now rejects a window whose end precedes its start.',
    head: 'fixture/schedule-windows',
    diff: 'diff --git a/sample-schedule.ts b/sample-schedule.ts\n+  validateWindow(start, end)',
    checks: [{ name: 'unit', state: 'PENDING' }]
  },
  RESULTS: {
    number: 8403,
    title: 'Summarize automation runs',
    body: 'The example results view shows the run summary and links to its conversation.',
    head: 'fixture/run-summary',
    diff: 'diff --git a/sample-summary.ts b/sample-summary.ts\n+  renderSummary(run)',
    checks: [{ name: 'unit', state: 'SUCCESS' }]
  },
  TRIGGERS: {
    number: 8404,
    title: 'Describe trigger choices in plain English',
    body: 'Each example trigger now has a short description.',
    head: 'fixture/trigger-labels',
    diff: 'diff --git a/sample-triggers.ts b/sample-triggers.ts\n+  label: describeTrigger(trigger)',
    checks: [{ name: 'unit', state: 'SUCCESS' }]
  },
  THREADS: {
    number: 8405,
    title: 'Keep bot replies in the originating Slack thread',
    body: 'The sample connector uses the originating thread identifier on replies.',
    head: 'fixture/thread-delivery',
    diff: 'diff --git a/sample-thread.ts b/sample-thread.ts\n-  reply(channel, text)\n+  reply(channel, text, thread)',
    checks: [{ name: 'unit', state: 'SUCCESS' }]
  }
}

const local = { repoId: KNOTPORT_REPO, repo: WORKBENCH_NAME }

export const WEBHOOKS: AdoptionFixture = {
  ...local,
  name: 'sample-event-routing',
  branch: ADOPTION_PULLS.WEBHOOKS.head,
  ago: 25 * MINUTE,
  pr: {
    number: ADOPTION_PULLS.WEBHOOKS.number,
    title: ADOPTION_PULLS.WEBHOOKS.title,
    state: 'merged',
    checks: 'success'
  },
  agents: [
    {
      handle: 'fixture-agent-router',
      state: 'done',
      ago: 25 * MINUTE,
      asked: 'Can the next bot take over the conversation workspace?',
      said: 'The router preserves the workspace conversation key. The bot integration checks passed.',
      earlier: [
        {
          asked: 'Trace the sample event first.',
          said: 'The first event reaches the connector correctly.'
        },
        {
          asked: 'Check whether the bot gets the second event.',
          said: 'It did after I preserved the conversation key.'
        }
      ]
    }
  ],
  commits: [
    { message: 'Add a sample conversation event', ago: 2 * HOUR },
    { message: 'Preserve the conversation key during routing', ago: HOUR }
  ]
}

const SCHEDULES: AdoptionFixture = {
  ...local,
  name: 'sample-schedule-windows',
  ago: 15 * MINUTE,
  pr: {
    number: ADOPTION_PULLS.SCHEDULES.number,
    title: ADOPTION_PULLS.SCHEDULES.title,
    state: 'open',
    checks: 'pending'
  },
  agents: [
    {
      handle: 'fixture-agent-schedule',
      agent: 'codex',
      state: 'working',
      ago: 4 * MINUTE,
      asked: 'Validate scheduling windows for automations.',
      said: 'I added the validation and am checking the boundary cases in CI.'
    }
  ],
  commits: [{ message: 'Validate sample schedule windows', ago: HOUR }]
}

const RESULTS: AdoptionFixture = {
  ...local,
  name: 'sample-run-summary',
  branch: ADOPTION_PULLS.RESULTS.head,
  ago: 2 * HOUR,
  pr: {
    number: ADOPTION_PULLS.RESULTS.number,
    title: ADOPTION_PULLS.RESULTS.title,
    state: 'open',
    checks: 'success'
  },
  agents: [
    {
      handle: 'fixture-agent-summary',
      state: 'done',
      ago: 2 * HOUR,
      asked: 'Surface automation summaries after a run.',
      said: 'The sample summary links to its conversation. The checks passed and the change is awaiting review.'
    }
  ],
  commits: [{ message: 'Show the sample automation summary', ago: 3 * HOUR }]
}

const CRON: AdoptionFixture = {
  ...local,
  name: 'sample-next-run-preview',
  branch: 'fixture/next-run-preview',
  ago: 50 * MINUTE,
  agents: [
    {
      handle: 'fixture-agent-preview',
      state: 'waiting',
      ago: 50 * MINUTE,
      asked: 'Show the next scheduled automation run.',
      said: 'The sample preview works. I am waiting for a decision on the display time zone.'
    }
  ]
}

const TRIGGERS: AdoptionFixture = {
  ...local,
  name: 'sample-trigger-descriptions',
  branch: ADOPTION_PULLS.TRIGGERS.head,
  ago: 5 * HOUR,
  pr: {
    number: ADOPTION_PULLS.TRIGGERS.number,
    title: ADOPTION_PULLS.TRIGGERS.title,
    state: 'open',
    checks: 'success'
  },
  agents: [
    {
      handle: 'fixture-agent-triggers',
      state: 'done',
      ago: 5 * HOUR,
      asked: 'Make automation trigger choices easier to understand.',
      said: 'The example now describes when each trigger runs. The unit check passed.'
    }
  ]
}

const AUTOMATION_DOCS: AdoptionFixture = {
  ...local,
  name: 'sample-automation-examples',
  branch: 'fixture/automation-examples',
  ago: 3 * HOUR,
  pr: { number: 8406, state: 'open', title: 'Add sample automation examples', checks: 'success' },
  commits: [{ message: 'Add a synthetic automation walkthrough', ago: 3 * HOUR }]
}

export const AUTOMATION_FIXTURES = [SCHEDULES, RESULTS, CRON, TRIGGERS]

const GPU_LOADER: AdoptionFixture = {
  repoId: ML_REPO,
  repo: DATA_LAB_NAME,
  name: 'sample-data-loader',
  branch: 'fixture/data-loader',
  host: 'fixture-ssh-host',
  ago: 30 * MINUTE,
  agents: [
    {
      handle: 'fixture-agent-data-loader',
      state: 'working',
      ago: 6 * MINUTE,
      asked: 'Measure the sample data loader queue.',
      said: 'I am checking whether batches can be prepared before the device finishes the previous one.'
    }
  ]
}

const SIDEBAR_PERF: AdoptionFixture = {
  ...local,
  name: 'sample-list-performance',
  ago: 10 * MINUTE,
  pr: { number: 8407, state: 'merged', title: 'Reduce sample list redraws', checks: 'success' },
  agents: [
    {
      handle: 'fixture-agent-terminal-search',
      state: 'working',
      ago: 3 * MINUTE,
      asked: 'Fix terminal search when the oldest scrollback page is removed.',
      said: 'I added a regression case and am testing repeated terminal searches.',
      earlier: [
        { asked: 'Is the sample list change ready?', said: 'It was merged nine days ago.' },
        {
          asked: 'Check terminal search as a separate task.',
          said: 'Search misses matches after old pages are removed.'
        }
      ]
    }
  ],
  commits: [
    { message: 'Reduce list redraws in the sample', ago: 9 * DAY },
    { message: 'Reproduce a terminal search across scrollback pages', ago: 10 * MINUTE }
  ]
}

const RELEASE: AdoptionFixture = {
  ...local,
  name: 'sample-build-verification',
  branch: 'fixture/verify-build',
  ago: 35 * MINUTE,
  bot: 'Release Steward',
  pr: { number: 8408, state: 'open', title: 'Verify a sample build', checks: 'success' },
  agents: [
    {
      handle: 'fixture-agent-release-check',
      state: 'done',
      ago: 35 * MINUTE,
      asked: 'Verify the test build metadata.',
      said: 'The sample version and artifact naming checks passed.'
    }
  ]
}

const SLACK_THREADS: AdoptionFixture = {
  ...local,
  name: 'sample-thread-delivery',
  branch: ADOPTION_PULLS.THREADS.head,
  ago: 40 * MINUTE,
  pr: {
    number: ADOPTION_PULLS.THREADS.number,
    title: ADOPTION_PULLS.THREADS.title,
    state: 'open',
    checks: 'success'
  },
  agents: [
    {
      handle: 'fixture-agent-thread-delivery',
      state: 'done',
      ago: 40 * MINUTE,
      asked: 'Keep bot replies in the original Slack thread.',
      said: 'The connector now reuses the thread identifier. The test is green and the change awaits review.'
    }
  ]
}

const COORDINATOR: AdoptionFixture = {
  ...local,
  name: 'sample-tools-coordinator',
  branch: 'fixture/tools-coordinator',
  ago: 10 * MINUTE,
  pr: { number: 8409, state: 'merged', title: 'Simplify sample build messages', checks: 'success' },
  agents: [
    {
      handle: 'fixture-agent-coordinator',
      state: 'done',
      ago: 10 * MINUTE,
      asked: 'Can you coordinate the remaining sample tasks?',
      said: 'I started three workspaces and recorded their results here.'
    }
  ]
}

const coordinated = (name: string, asked: string, said: string): AdoptionFixture => ({
  ...local,
  name,
  parent: COORDINATOR.name,
  ago: 15 * MINUTE,
  agents: [{ handle: `fixture-agent-${name}`, state: 'working', ago: 5 * MINUTE, asked, said }]
})

export const COORDINATED_FIXTURES = [
  COORDINATOR,
  coordinated(
    'sample-tool-picker',
    'Validate tool selection.',
    'I added an MCP tool selection case.'
  ),
  coordinated(
    'sample-tool-template',
    'Update the bot tool template.',
    'I am checking the template arguments.'
  ),
  coordinated(
    'sample-tool-login',
    'Check sign-in for bot tools.',
    'The test now covers the unavailable session.'
  )
]

export const FIXTURES = {
  WEBHOOKS,
  AUTOMATION_DOCS,
  GPU_LOADER,
  SIDEBAR_PERF,
  RELEASE,
  SLACK_THREADS
}
