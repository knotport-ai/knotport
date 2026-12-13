export const DEFAULT_REMOTE_MCP_BASE_URL = 'https://api.knotport.com'
export const REMOTE_MCP_PATH = '/mcp'
export const OAUTH_PROTECTED_RESOURCE_PATH = '/.well-known/oauth-protected-resource'

export type ResolvedRemoteMcpEndpoint = {
  mcpUrl: string
  wellKnownUrl: string
  isLocalDev: boolean
}

function isLoopbackHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase()
  return normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '[::1]'
}

function parseUsableBaseUrl(raw: string | null | undefined): URL | null {
  const trimmed = raw?.trim()
  if (!trimmed) {
    return null
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null
    }
    if (parsed.hostname.toLowerCase().endsWith('.invalid')) {
      return null
    }
    return parsed
  } catch {
    return null
  }
}

export function resolveRemoteMcpEndpoint(
  cloudApiBaseUrl?: string | null
): ResolvedRemoteMcpEndpoint {
  const parsed = parseUsableBaseUrl(cloudApiBaseUrl) ?? new URL(DEFAULT_REMOTE_MCP_BASE_URL)
  const trimmedPath = parsed.pathname.replace(/\/+$/, '')
  const mcpPath = trimmedPath.endsWith(REMOTE_MCP_PATH)
    ? trimmedPath
    : `${trimmedPath}${REMOTE_MCP_PATH}`
  return {
    mcpUrl: `${parsed.origin}${mcpPath}`,
    wellKnownUrl: `${parsed.origin}${OAUTH_PROTECTED_RESOURCE_PATH}`,
    isLocalDev: isLoopbackHost(parsed.hostname)
  }
}
