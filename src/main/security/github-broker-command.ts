import {
  auditGithubBrokerUse,
  githubBrokerGrant,
  githubBrokerPrincipal,
  type GitHubBrokerPrincipal
} from './github-broker-auth'
import { GITHUB_BROKER_WARMUP_COMMAND } from '../../shared/security/github-broker-contract'
import { githubBrokerCredential } from './github-broker-credentials'
import {
  GITHUB_BROKER_SIGN_IN,
  githubBrokerCredentialGuidance
} from './github-broker-cli-credential'
import {
  planGithubCommand,
  type GitHubCommandPlan,
  type GitHubWriteBody
} from './github-broker-command-plan'
import { githubHomeRepository, isCommand } from './github-broker-command-options'
import {
  readCredentialCheckedResponse,
  readResponse,
  property,
  checkCreatedIssue,
  ISSUE_CREATE_UNCONFIRMED
} from './github-broker-response'
import { GitHubBrokerCommandError, refuse } from './github-broker-error'
import { GITHUB_GRAPHQL_TARGET_QUERY, isGithubGraphqlTarget } from './github-broker-graphql'
import { GITHUB_BROKER_API_ORIGIN, requestGithubBrokerApi } from './github-broker-http2'
import type { GithubMergePlan } from './github-broker-merge-plan'

export { GitHubBrokerCommandError } from './github-broker-error'

const BOT_HOME_COMMANDS = new Set(['repo view', 'issue view', 'issue list', 'issue create'])
export async function runGithubBrokerCommand(
  token: string | undefined,
  request: unknown,
  signal?: AbortSignal,
  services = { loadCredential: githubBrokerCredential, fetch: requestGithubBrokerApi },
  replyStream?: (chunks: AsyncIterable<Uint8Array>) => Promise<void>,
  authorizeBotHome?: (principal: GitHubBrokerPrincipal) => boolean
): Promise<{ data: unknown; format?: GitHubCommandPlan['format'] | 'raw'; exitCode?: number }> {
  const grant = githubBrokerGrant(token)
  let auditPrincipal: Parameters<typeof auditGithubBrokerUse>[0] = grant
  let operation = 'gh'
  let outcome = 'denied'
  try {
    if (!grant || !isCommand(request)) {
      refuse('GitHub requires a valid owner workspace capability')
    }
    const assertBotHomeGrant = (invalidate?: () => void) => {
      if (!grant.github.botProjectId) {
        return
      }
      const botHome = githubBrokerPrincipal(token)
      if (!botHome || !authorizeBotHome?.(botHome)) {
        invalidate?.()
        refuse(
          'GitHub issue access for this bot changed. Check its Project settings and start a new chat.'
        )
      }
    }
    assertBotHomeGrant()
    if (request.command === GITHUB_BROKER_WARMUP_COMMAND && request.args.length === 0) {
      operation = 'warmup'
      outcome = 'ready'
      return { data: null }
    }
    if (grant.github.botProjectId && !BOT_HOME_COMMANDS.has(request.command)) {
      refuse(
        'This bot is authorized for repository and issue reads and issue creation. Use the repository workspace for other GitHub commands.'
      )
    }
    const selected =
      'repositories' in grant.github
        ? githubHomeRepository(request, grant.github.repositories)
        : grant.github
    const principal = { ...grant, github: { writable: grant.github.writable, ...selected } }
    auditPrincipal = principal
    const repository = selected?.repository ?? ''
    const action = planGithubCommand(request, repository)
    const raw = request.command === 'api' && request.raw === true
    operation = action.operation
    if ((action.body || action.merge || action.graphql?.writable) && !principal.github.writable) {
      refuse('This workspace has read-only GitHub access')
    }
    const credential = await services
      .loadCredential(principal)
      .catch((error: unknown) => refuse(githubBrokerCredentialGuidance(error)))
    const assertSession = () => {
      if (!githubBrokerGrant(token)) {
        credential.invalidate()
        refuse('The owner workspace capability expired or was revoked')
      }
      if (signal?.aborted) {
        refuse('The GitHub command was cancelled')
      }
      assertBotHomeGrant(credential.invalidate)
    }
    const assertCurrent = async () => {
      assertSession()
      const current = await credential.isCurrent()
      assertSession()
      if (!current) {
        refuse(`The host GitHub authorization changed. ${GITHUB_BROKER_SIGN_IN}`)
      }
    }
    const timeout = AbortSignal.timeout(15_000)
    const send = async (
      path: string,
      body?: GitHubWriteBody,
      accept?: string,
      plainText = false,
      stream = false,
      writes = false
    ): Promise<unknown> => {
      await assertCurrent()
      const response = await services.fetch(`${GITHUB_BROKER_API_ORIGIN}${path}`, {
        method: body ? 'POST' : 'GET',
        redirect: 'error',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        headers: {
          Authorization: `Bearer ${credential.value}`,
          Accept: accept ?? 'application/vnd.github+json',
          'Content-Type': 'application/json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'Knotport'
        },
        ...(body ? { body: JSON.stringify(body) } : {})
      })
      outcome = `http-${response.status}`
      if (!response.ok) {
        if (response.status === 401) {
          credential.invalidate()
        }
        await response.body?.cancel().catch(() => {})
        if (response.status === 401) {
          refuse(`GitHub could not authenticate the host account. ${GITHUB_BROKER_SIGN_IN}`)
        }
        if (response.status === 403 || response.status === 404) {
          refuse(
            `GitHub returned HTTP ${response.status}. Check that the signed-in account can access the repository and perform this operation.`
          )
        }
        refuse(`GitHub replied with HTTP ${response.status}`)
      }
      try {
        // Validate after the full body arrives, before handing any bytes to the workspace.
        const bytes = await readCredentialCheckedResponse(response, credential.value)
        await assertCurrent()
        if (stream && replyStream) {
          await replyStream(
            (async function* () {
              await assertCurrent()
              yield bytes
            })()
          )
          return null
        }
        return readResponse(bytes, plainText)
      } catch (error) {
        if (writes && error instanceof GitHubBrokerCommandError) {
          refuse('A GitHub write was attempted. Check its outcome before retrying.')
        }
        throw error
      }
    }
    const approveMerge = async (
      plan: GithubMergePlan,
      number: unknown,
      head: unknown,
      identity: unknown
    ) => {
      const login = property(identity, 'login')
      if (
        principal.github.account &&
        (typeof login !== 'string' ||
          principal.github.account.toLowerCase() !== login.toLowerCase())
      ) {
        refuse('The GitHub credential does not match the enrolled account')
      }
      const current = githubBrokerPrincipal(token)
      if (!token || !current) {
        return refuse('The owner workspace capability expired or was revoked')
      }
      const { requestGithubBrokerMerge } = await import('./github-broker-merge.js')
      await assertCurrent()
      outcome = 'approval-required'
      return requestGithubBrokerMerge(current, plan, login, number, head, {
        workspaceToken: token,
        credential: credential.value
      })
    }
    if (action.merge) {
      const [pull, identity] = await Promise.all([send(action.path), send('/user')])
      return await approveMerge(
        action.merge,
        property(pull, 'number'),
        property(property(pull, 'head'), 'sha'),
        identity
      )
    }
    if (action.graphql) {
      const { query, variables, targets, merge } = action.graphql
      for (const target of targets) {
        const lookup = send('/graphql', {
          query: GITHUB_GRAPHQL_TARGET_QUERY,
          variables: { id: target.id }
        })
        const [result, identity] = merge
          ? await Promise.all([lookup, send('/user')])
          : [await lookup, undefined]
        if (!isGithubGraphqlTarget(result, target, repository)) {
          refuse('The GitHub GraphQL mutation target is outside the enrolled repository')
        }
        if (merge) {
          const pull = property(property(result, 'data'), 'node')
          return await approveMerge(
            merge,
            property(pull, 'number'),
            property(pull, 'headRefOid'),
            identity
          )
        }
      }
      return {
        data: await send(
          '/graphql',
          { query, variables },
          undefined,
          raw,
          raw && !action.graphql.writable,
          action.graphql.writable
        ),
        ...(raw ? { format: 'raw' } : {})
      }
    }
    let body = action.body
    let path = action.path
    if (action.checks) {
      const pull = await send(path)
      const sha = property(property(pull, 'head'), 'sha')
      if (typeof sha !== 'string' || !/^[a-f0-9]{40}$/i.test(sha)) {
        refuse('GitHub did not return the pull request head commit')
      }
      path = `/repos/${repository}/commits/${sha}/check-runs`
    }
    if (action.defaultBase && body && 'title' in body) {
      const repo = await send(`/repos/${repository}`)
      const base =
        repo && typeof repo === 'object' && 'default_branch' in repo ? repo.default_branch : null
      if (typeof base !== 'string' || !base) {
        refuse('GitHub did not return a default branch for this repository')
      }
      body = { ...body, base }
    }
    let data = await send(
      path,
      body,
      action.accept,
      raw || action.format === 'text',
      raw && !body,
      Boolean(body)
    ).catch((error: unknown) => {
      if (operation === 'issue-create' && !(error instanceof GitHubBrokerCommandError)) {
        refuse(ISSUE_CREATE_UNCONFIRMED)
      }
      throw error
    })
    if (operation === 'issue-create') {
      const warning = checkCreatedIssue(data, repository, body?.labels)
      if (warning) {
        return { data: warning, format: 'text' }
      }
    }
    if (action.collection) {
      data = property(data, action.collection)
    }
    if (action.issuesOnly) {
      if (Array.isArray(data)) {
        data = data.filter((item: unknown) => !property(item, 'pull_request'))
      } else if (property(data, 'pull_request')) {
        refuse('This number identifies a pull request. Use gh pr view to open it.')
      }
    }
    const exitCode =
      request.native && request.command === 'pr checks' ? githubChecksExitCode(data) : undefined
    if (request.jsonFields) {
      return { data: selectGithubOutput(data, request.jsonFields), exitCode }
    }
    return { data, format: raw ? 'raw' : action.format, ...(exitCode ? { exitCode } : {}) }
  } finally {
    auditGithubBrokerUse(auditPrincipal, operation, outcome)
  }
}
import {
  githubChecksExitCode,
  selectGithubOutput
} from '../../shared/security/github-broker-output'
