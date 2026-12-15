import { githubBrokerRepository } from '../../shared/security/github-broker-contract'
import { githubActionsOptions } from './github-broker-actions-plan'
import { refuse } from './github-broker-error'
import type { GitHubCapabilityRepository } from './session-capability-token'

export type GitHubCommandRequest = {
  command: string
  args: string[]
  branch?: string
  raw?: boolean
  jsonFields?: string
  native?: boolean
}
export function isCommand(value: unknown): value is GitHubCommandRequest {
  if (!value || typeof value !== 'object' || !('command' in value) || !('args' in value)) {
    return false
  }
  return (
    typeof value.command === 'string' &&
    value.command.length < 32 &&
    (!('raw' in value) || typeof value.raw === 'boolean') &&
    (!('native' in value) || typeof value.native === 'boolean') &&
    (!('jsonFields' in value) ||
      value.jsonFields === undefined ||
      (typeof value.jsonFields === 'string' && value.jsonFields.length <= 1024)) &&
    (!('branch' in value) ||
      value.branch === undefined ||
      (typeof value.branch === 'string' && value.branch.length < 255)) &&
    Array.isArray(value.args) &&
    value.args.length <= 30 &&
    value.args.every((argument) => typeof argument === 'string' && argument.length <= 65536)
  )
}

const ISSUE_CREATE_LABELS = ['--label', '-l']

function options(args: string[], names: string[], switches: string[] = [], repeat: string[] = []) {
  const values = new Map<string, string>()
  const flags = new Set<string>()
  const positionals: string[] = []
  const repeated: string[] = []
  for (let index = 0; index < args.length; index++) {
    const raw = args[index]!
    const equal = raw.indexOf('=')
    const option = equal > 0 ? raw.slice(0, equal) : raw
    if (
      names.includes(option) ||
      repeat.includes(option) ||
      ['--repo', '-R', '--hostname'].includes(option)
    ) {
      const value = equal > 0 ? raw.slice(equal + 1) : args[++index]
      if (value === undefined || (equal === -1 && value.startsWith('--')) || values.has(option)) {
        refuse('Invalid or repeated GitHub option')
      }
      if (repeat.includes(option)) {
        repeated.push(value)
      } else {
        values.set(option, value)
      }
    } else if (switches.includes(raw)) {
      flags.add(raw)
    } else if (raw.startsWith('-')) {
      refuse('This GitHub option is unavailable in the workspace sandbox')
    } else {
      positionals.push(raw)
    }
  }
  return { values, flags, positionals, repeated }
}

export function targetMatches(values: Map<string, string>, repository: string): boolean {
  return (
    !(values.has('--repo') && values.has('-R')) &&
    (!values.has('--hostname') || values.get('--hostname') === 'github.com') &&
    ['--repo', '-R'].every((flag) => {
      const value = values.get(flag)
      return (
        value === undefined ||
        githubBrokerRepository(value.replace(/^github\.com\//i, '')) === repository
      )
    })
  )
}

const optionsByCommand: Record<string, readonly [string[], string[], string[]?]> = {
  'auth status': [[], []],
  'repo view': [[], []],
  'pr view': [[], []],
  'pr checks': [[], []],
  'pr diff': [[], ['--patch']],
  'pr comment': [['--body', '-b'], []],
  'pr merge': [
    ['--match-head-commit', '--subject', '-t', '--body', '-b'],
    ['--merge', '-m', '--squash', '-s', '--rebase', '-r']
  ],
  'issue view': [[], []],
  'issue list': [
    ['--state', '-s', '--limit', '-L', '--assignee', '-a', '--author', '-A', '--label', '-l'],
    []
  ],
  'issue comment': [['--body', '-b'], []],
  'issue create': [['--title', '-t', '--body', '-b'], [], ISSUE_CREATE_LABELS],
  ...githubActionsOptions,
  'pr list': [['--state', '-s', '--limit', '-L', '--head', '-H', '--base', '-B'], []],
  'pr create': [
    ['--title', '-t', '--body', '-b', '--base', '-B', '--head', '-H'],
    ['--draft', '-d']
  ],
  'pr review': [
    ['--body', '-b'],
    ['--approve', '-a', '--comment', '-c', '--request-changes', '-r']
  ]
}

export function commandOptions(request: GitHubCommandRequest) {
  const available = optionsByCommand[request.command]
  if (!available || !Object.hasOwn(optionsByCommand, request.command)) {
    refuse(
      'This GitHub command is unavailable in Knotport. Run it in your own terminal outside the chat.'
    )
  }
  return options(request.args, ...available)
}

export function githubHomeRepository(
  request: GitHubCommandRequest,
  repositories: readonly GitHubCapabilityRepository[]
): GitHubCapabilityRepository | undefined {
  if (
    ![
      'auth status',
      'repo view',
      'issue view',
      'issue list',
      'issue create',
      'pr view',
      'pr checks'
    ].includes(request.command)
  ) {
    refuse('Run this GitHub command from the repository’s Knotport workspace.')
  }
  const { values, positionals } = commandOptions(request)
  const target = values.get('--repo') ?? values.get('-R')
  if (request.command === 'auth status' && target === undefined) {
    return undefined
  }
  const positional = request.command === 'repo view' ? positionals[0] : undefined
  if (
    (values.has('--repo') && values.has('-R')) ||
    (target !== undefined && positional !== undefined)
  ) {
    refuse('Specify one GitHub repository target.')
  }
  const slug = githubBrokerRepository((target ?? positional)?.replace(/^github\.com\//i, ''))
  if (!slug) {
    refuse('In Home Chat, choose a repository with --repo OWNER/REPO.')
  }
  const matching = repositories.filter(({ repository }) => repository === slug)
  if (matching.length > 1) {
    refuse(
      'This repository has multiple account bindings. Run the command in its Knotport workspace.'
    )
  }
  if (!matching[0]) {
    refuse(
      'This repository is outside the Home Chat scope. Add it as a local Knotport project and start a new chat.'
    )
  }
  return matching[0]
}
