import { fixtureRepoId } from './bot-orchestration-eval-fixtures'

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
