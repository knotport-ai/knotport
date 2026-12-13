export const GITHUB_BROKER_TOKEN_ENV = 'KNOTPORT_GITHUB_BROKER_CAPABILITY'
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
