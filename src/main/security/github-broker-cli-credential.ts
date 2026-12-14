import { stat } from 'node:fs/promises'
import { delimiter, isAbsolute } from 'node:path'
import { homedir } from 'node:os'
import { normalizeGhAccountBinding } from '../../shared/github/accounts/account-binding'
import { ghExecFileAsync } from '../git/command-runner/hosted-cli/gh-exec-file'
import { stripAmbientGhTokenEnv } from '../github/accounts/gh-account-token'
import {
  extractExecError,
  isMissingCommandBinaryError
} from '../git/command-runner/process-capture/exec-error'
import { isCommandOnLocalPath } from '../ipc/command-path/command-path-resolver'

export const GITHUB_BROKER_CREDENTIAL_UNAVAILABLE = 'The host GitHub account is unavailable'
export const GITHUB_BROKER_SIGN_IN =
  'Run gh auth login --hostname github.com in your own terminal on the Knotport host, then retry. For a repository with a saved account, sign in to that account.'

export class GitHubBrokerCredentialError extends Error {
  constructor(readonly reason: 'cli-missing' | 'sign-in-required') {
    super(GITHUB_BROKER_CREDENTIAL_UNAVAILABLE)
  }
}

export function githubBrokerCredentialGuidance(error: unknown): string {
  const reason = error instanceof GitHubBrokerCredentialError ? error.reason : undefined
  if (reason === 'cli-missing') {
    return 'The GitHub CLI (gh) is missing on the Knotport host. Install it there, then run gh auth login --hostname github.com in your own terminal.'
  }
  const guidance =
    reason === 'sign-in-required'
      ? GITHUB_BROKER_SIGN_IN
      : 'Check that gh works in your own terminal on the Knotport host, then retry.'
  return `${GITHUB_BROKER_CREDENTIAL_UNAVAILABLE}. ${guidance}`
}

async function hostGhIsMissing(
  error: unknown,
  cwd: string,
  env: NodeJS.ProcessEnv
): Promise<boolean> {
  if (
    process.platform === 'win32' ||
    !(error instanceof Error) ||
    !('syscall' in error) ||
    error.syscall !== 'spawn gh' ||
    !isMissingCommandBinaryError(error) ||
    !env.PATH?.split(delimiter).every(isAbsolute)
  ) {
    return false
  }
  // ENOENT can also mean the working directory or an existing shim’s interpreter is missing.
  return (await stat(cwd)).isDirectory() && !(await isCommandOnLocalPath('gh', { env, cwd }))
}

const GH_AUTH_TOKEN_UNAVAILABLE =
  /\b(?:no oauth token found|not logged (?:in|into)|the token for [^\r\n]+ has expired)\b/i

async function classifyGithubCliCredentialError(
  error: unknown,
  cwd: string,
  env: NodeJS.ProcessEnv
): Promise<GitHubBrokerCredentialError | undefined> {
  if (await hostGhIsMissing(error, cwd, env).catch(() => false)) {
    return new GitHubBrokerCredentialError('cli-missing')
  }
  if (
    error instanceof Error &&
    !('timedOut' in error && error.timedOut === true) &&
    !('outputTruncated' in error && error.outputTruncated === true) &&
    GH_AUTH_TOKEN_UNAVAILABLE.test(extractExecError(error).stderr)
  ) {
    return new GitHubBrokerCredentialError('sign-in-required')
  }
  return undefined
}

export async function lookupGhCredential(account?: string): Promise<string> {
  const binding =
    account === undefined
      ? undefined
      : normalizeGhAccountBinding({ host: 'github.com', user: account })
  if (account !== undefined && !binding) {
    throw new Error(GITHUB_BROKER_CREDENTIAL_UNAVAILABLE)
  }
  const cwd = homedir()
  const env = { ...stripAmbientGhTokenEnv(process.env), GH_PROMPT_DISABLED: '1' }
  try {
    const args = ['auth', 'token', '--hostname', 'github.com']
    if (binding) {
      args.push('--user', binding.user)
    }
    const result = await ghExecFileAsync(args, {
      cwd,
      env,
      timeout: 5000
    })
    const token = result.stdout.trim()
    if (token && !/\s/.test(token)) {
      return token
    }
  } catch (error) {
    const failure = await classifyGithubCliCredentialError(error, cwd, env)
    if (failure) {
      throw failure
    }
    // Neither a child failure nor its captured output should leave the broker.
  }

  throw new Error(GITHUB_BROKER_CREDENTIAL_UNAVAILABLE)
}
