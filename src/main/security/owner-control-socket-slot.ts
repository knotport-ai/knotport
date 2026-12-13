// Leaf state slot for the active owner RPC control socket path so security sandbox
// modules can read it without pulling the full runtime RPC server graph into CLI builds.
let activeOwnerControlSocketPath: string | null = null

export function getActiveOwnerControlSocketPath(): string | null {
  return activeOwnerControlSocketPath
}

export function setActiveOwnerControlSocketPath(endpoint: string | null): void {
  activeOwnerControlSocketPath = endpoint
}

export function clearActiveOwnerControlSocketPath(expectedEndpoint?: string | null): void {
  if (expectedEndpoint === undefined || activeOwnerControlSocketPath === expectedEndpoint) {
    activeOwnerControlSocketPath = null
  }
}

let activeAgentBrokerEndpoint: string | null = null
let activeAgentBrokerGitProxyPort: number | undefined

export function getActiveAgentBrokerEndpoint(): string | null {
  return activeAgentBrokerEndpoint
}

export function getActiveAgentBrokerGitProxyPort(): number | undefined {
  return activeAgentBrokerGitProxyPort
}

export function setActiveAgentBrokerEndpoint(endpoint: string, githubGitProxyPort?: number): void {
  activeAgentBrokerEndpoint = endpoint
  activeAgentBrokerGitProxyPort = githubGitProxyPort
}

export function clearActiveAgentBrokerEndpoint(expectedEndpoint?: string | null): void {
  if (expectedEndpoint === undefined || activeAgentBrokerEndpoint === expectedEndpoint) {
    activeAgentBrokerEndpoint = null
    activeAgentBrokerGitProxyPort = undefined
  }
}
