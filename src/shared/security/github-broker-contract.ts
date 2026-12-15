// Informational for the local settings and chat surfaces. The host checks each launch separately.
export const FOREGROUND_OWNER_DISCOVERY_RUNTIME_CAPABILITY =
  'workspace.foreground-owner-discovery.v1'

export const NATIVE_OWNER_EXECUTION_CAPABILITY = 'workspace.local-owner-execution.v1'

export const GITHUB_BROKER_TOKEN_ENV = 'KNOTPORT_GITHUB_BROKER_CAPABILITY'
export const GITHUB_BROKER_STATUS_ENV = 'KNOTPORT_GITHUB_BROKER_STATUS'
export const GITHUB_BROKER_BOT_TURN_UNAVAILABLE =
  'Open the repository in Knotport and use gh in its project chat.'
export const GITHUB_BROKER_REPOSITORY_ENV = 'KNOTPORT_GITHUB_BROKER_REPOSITORY'
export const GITHUB_BROKER_GIT_PROXY_ENV = 'KNOTPORT_GITHUB_BROKER_GIT_PROXY'
export const GITHUB_BROKER_METHOD = 'security.github.command'
export const GITHUB_BROKER_WARMUP_COMMAND = '__warmup status'
export const GITHUB_BROKER_MERGE_ACTION = 'github.broker.merge'
export const GITHUB_GIT_TRANSPORT_HOST = 'knotport-github.invalid'

const GITHUB_REPOSITORY = /^[a-z\d](?:[a-z\d-]{0,38})\/[a-z\d_.-]{1,100}$/i

export function githubBrokerRepository(value: unknown): string | null {
  if (typeof value !== 'string' || !GITHUB_REPOSITORY.test(value)) {
    return null
  }
  const name = value.split('/')[1]
  return name === '.' || name === '..' ? null : value.toLowerCase()
}
