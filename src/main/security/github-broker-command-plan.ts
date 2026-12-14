import { githubBrokerRepository } from '../../shared/security/github-broker-contract'
import { planGithubActions } from './github-broker-actions-plan'
import { planGithubApi } from './github-broker-api-plan'
import { refuse } from './github-broker-error'
import type { GitHubGraphqlPlan } from './github-broker-graphql'
import { planGithubMerge, type GithubMergePlan } from './github-broker-merge-plan'
import {
  commandOptions,
  targetMatches,
  type GitHubCommandRequest
} from './github-broker-command-options'

export type GitHubWriteBody = Record<string, unknown>

export type GitHubCommandPlan = {
  operation: string
  path: string
  body?: GitHubWriteBody
  format?: 'status' | 'url' | 'text'
  accept?: string
  graphql?: GitHubGraphqlPlan
  merge?: GithubMergePlan
  collection?: 'check_runs' | 'workflow_runs' | 'workflows'
  checks?: true
  issuesOnly?: true
  defaultBase?: true
}

export function planGithubCommand(
  request: GitHubCommandRequest,
  repository: string
): GitHubCommandPlan {
  if (request.command === 'api') {
    return planGithubApi(request.args, repository)
  }
  const root = `/repos/${repository}`
  const { values, flags, positionals, repeated } = commandOptions(request)
  if (!targetMatches(values, repository) || positionals.length > 1) {
    refuse('This GitHub command is outside the session repository scope')
  }
  const value = (long: string, short: string) => values.get(long) ?? values.get(short)
  const positional = positionals[0]
  const actions = planGithubActions(request.command, root, value, positional, request.branch)
  if (actions) {
    return actions
  }
  switch (request.command) {
    case 'auth status':
      if (!positional) {
        return { operation: 'auth-status', path: '/user', format: 'status' }
      }
      break
    case 'repo view':
      if (
        !positional ||
        githubBrokerRepository(positional.replace(/^github\.com\//i, '')) === repository
      ) {
        return { operation: 'repo-view', path: root }
      }
      break
    case 'pr view':
    case 'pr checks':
    case 'pr diff':
    case 'pr comment':
    case 'pr merge':
    case 'issue view':
    case 'issue comment':
    case 'pr review': {
      const item = /^(?:https:\/\/github\.com\/([^/]+\/[^/]+)\/(pull|issues)\/)?([1-9]\d*)$/.exec(
        positional ?? ''
      )
      const issue = request.command.startsWith('issue ')
      if (
        !item ||
        (item[1] &&
          (githubBrokerRepository(item[1]) !== repository ||
            item[2] !== (issue ? 'issues' : 'pull')))
      ) {
        refuse('An in-scope pull request or issue number is required')
      }
      const path = `${root}/${issue ? 'issues' : 'pulls'}/${item[3]}`
      if (request.command === 'pr merge') {
        const methods = [
          ['merge', '--merge', '-m'],
          ['squash', '--squash', '-s'],
          ['rebase', '--rebase', '-r']
        ].filter(([, flag, alias]) => flags.has(flag!) || flags.has(alias!))
        if (methods.length > 1) {
          refuse('Choose one GitHub pull request merge method')
        }
        return {
          operation: 'pr-merge-approval',
          path,
          merge: planGithubMerge({
            method: methods[0]?.[0],
            expectedHead: values.get('--match-head-commit'),
            title: value('--subject', '-t'),
            message: value('--body', '-b')
          })
        }
      }
      if (request.command === 'pr view') {
        return { operation: 'pr-view', path }
      }
      if (request.command === 'issue view') {
        return { operation: 'issue-view', path, issuesOnly: true }
      }
      if (request.command === 'pr checks') {
        return { operation: 'pr-checks', path, checks: true, collection: 'check_runs' }
      }
      if (request.command === 'pr diff') {
        const media = flags.has('--patch') ? 'patch' : 'diff'
        return {
          operation: 'pr-diff',
          path,
          accept: `application/vnd.github.${media}`,
          format: 'text'
        }
      }
      if (request.command.endsWith(' comment')) {
        const body = value('--body', '-b')
        if (!body?.trim()) {
          refuse('Supply a comment with --body or --body-file')
        }
        return {
          operation: issue ? 'issue-comment' : 'pr-comment',
          path: `${root}/issues/${item[3]}/comments`,
          body: { body },
          format: 'url'
        }
      }
      const event =
        flags.has('--approve') || flags.has('-a')
          ? 'APPROVE'
          : flags.has('--request-changes') || flags.has('-r')
            ? 'REQUEST_CHANGES'
            : flags.has('--comment') || flags.has('-c')
              ? 'COMMENT'
              : null
      if (event) {
        return {
          operation: 'pr-review',
          path: `${path}/reviews`,
          body: { event, body: value('--body', '-b') }
        }
      }
      break
    }
    case 'pr list':
    case 'issue list': {
      const issue = request.command === 'issue list'
      const query = new URLSearchParams({
        state: value('--state', '-s') ?? 'open',
        per_page: value('--limit', '-L') ?? '30'
      })
      const filters: readonly (readonly [string, string, string])[] = issue
        ? [
            ['assignee', 'assignee', '-a'],
            ['author', 'creator', '-A'],
            ['label', 'labels', '-l']
          ]
        : [
            ['head', 'head', '-H'],
            ['base', 'base', '-B']
          ]
      for (const [flag, key, alias] of filters) {
        const name = value(`--${flag}`, alias)
        if (name) {
          query.set(key, name)
        }
      }
      if (!positional) {
        if (issue) {
          return { operation: 'issue-list', path: `${root}/issues?${query}`, issuesOnly: true }
        }
        return { operation: 'pr-list', path: `${root}/pulls?${query}` }
      }
      break
    }
    case 'pr create': {
      const title = value('--title', '-t')
      const head = value('--head', '-H') ?? request.branch
      const base = value('--base', '-B')
      if (!positional && title && head) {
        return {
          operation: 'pr-create',
          path: `${root}/pulls`,
          format: 'url',
          ...(base ? {} : { defaultBase: true }),
          body: {
            title,
            head,
            base,
            body: value('--body', '-b') ?? '',
            draft: flags.has('--draft') || flags.has('-d')
          }
        }
      }
      break
    }
    case 'issue create': {
      const title = value('--title', '-t')
      const body = value('--body', '-b')
      if (positional || !title?.trim() || body === undefined) {
        refuse('Supply an issue title and --body or --body-file.')
      }
      const labels = [
        ...new Set(repeated.flatMap((label) => label.split(',').map((name) => name.trim())))
      ].filter(Boolean)
      return {
        operation: 'issue-create',
        path: `${root}/issues`,
        format: 'url',
        body: { title, body, ...(labels.length ? { labels } : {}) }
      }
    }
  }
  return refuse('These GitHub arguments are unavailable in the workspace sandbox')
}
