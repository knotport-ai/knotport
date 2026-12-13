export class GitHubBrokerCommandError extends Error {}

export function refuse(message: string): never {
  throw new GitHubBrokerCommandError(message)
}
