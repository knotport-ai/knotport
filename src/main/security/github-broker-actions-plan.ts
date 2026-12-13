import type { GitHubCommandPlan } from './github-broker-command-plan'
import { refuse } from './github-broker-error'

export const githubActionsOptions: Record<string, readonly [string[], string[]]> = {
  'run list': [
    [
      '--limit',
      '-L',
      '--branch',
      '-b',
      '--commit',
      '-c',
      '--status',
      '-s',
      '--event',
      '-e',
      '--workflow',
      '-w',
      '--user',
      '-u'
    ],
    []
  ],
  'run view': [[], []],
  'workflow list': [['--limit', '-L'], []],
  'workflow view': [[], []],
  'workflow run': [['--ref', '-r'], []]
}

export function planGithubActions(
  command: string,
  root: string,
  value: (flag: string, alias: string) => string | undefined,
  positional?: string,
  branch?: string
): GitHubCommandPlan | undefined {
  switch (command) {
    case 'run list': {
      const workflow = value('--workflow', '-w')
      const path = workflow
        ? `${root}/actions/workflows/${workflowIdentifier(workflow)}/runs`
        : `${root}/actions/runs`
      const query = new URLSearchParams({ per_page: value('--limit', '-L') ?? '20' })
      for (const [flag, key, alias] of [
        ['branch', 'branch', '-b'],
        ['commit', 'head_sha', '-c'],
        ['status', 'status', '-s'],
        ['event', 'event', '-e'],
        ['user', 'actor', '-u']
      ] as const) {
        const filter = value(`--${flag}`, alias)
        if (filter) {
          query.set(key, filter)
        }
      }
      if (!positional) {
        return { operation: 'run-list', path: `${path}?${query}`, collection: 'workflow_runs' }
      }
      break
    }
    case 'run view':
      if (positional && /^[1-9]\d*$/.test(positional)) {
        return { operation: 'run-view', path: `${root}/actions/runs/${positional}` }
      }
      break
    case 'workflow list':
      if (!positional) {
        const query = new URLSearchParams({ per_page: value('--limit', '-L') ?? '50' })
        return {
          operation: 'workflow-list',
          path: `${root}/actions/workflows?${query}`,
          collection: 'workflows'
        }
      }
      break
    case 'workflow view':
      if (positional) {
        return {
          operation: 'workflow-view',
          path: `${root}/actions/workflows/${workflowIdentifier(positional)}`
        }
      }
      break
    case 'workflow run': {
      const ref = value('--ref', '-r') ?? branch
      if (positional && ref) {
        return {
          operation: 'workflow-run',
          path: `${root}/actions/workflows/${workflowIdentifier(positional)}/dispatches`,
          body: { ref }
        }
      }
      break
    }
  }
  return undefined
}

function workflowIdentifier(value: string): string {
  if (!/^(?:[1-9]\d*|[\w.-]+\.ya?ml)$/.test(value)) {
    refuse('Use the workflow ID or YAML filename through the broker')
  }
  return value
}
