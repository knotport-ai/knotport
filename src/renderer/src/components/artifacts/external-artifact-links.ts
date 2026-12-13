export type ExternalArtifactLinkProvider = 'openai' | 'claude' | 'github' | 'web'

export type ExternalArtifactLink = {
  id: string
  title: string
  url: string
  provider: ExternalArtifactLinkProvider
  summary: string
  createdAt: string
  publishedResourceId?: string | null
}

export type AddExternalArtifactLinkInput = {
  title?: string
  url: string
  summary?: string
  publishedResourceId?: string | null
}

export const EXTERNAL_ARTIFACT_LINKS_STORAGE_KEY = 'knotport.artifacts.externalLinks.v1'

const OPENAI_HOSTS = ['chatgpt.com', 'chat.openai.com', 'openai.com'] as const
const CLAUDE_HOSTS = ['claude.ai', 'claude.site', 'anthropic.com'] as const
const GITHUB_HOSTS = ['github.com', 'gist.github.com'] as const

function matchesHost(hostname: string, domains: readonly string[]): boolean {
  return domains.some((domain) => hostname === domain || hostname.endsWith(`.${domain}`))
}

export function parseExternalHttpUrl(rawUrl: string): URL | null {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    return null
  }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null
    }
    if (!parsed.hostname) {
      return null
    }
    return parsed
  } catch {
    return null
  }
}

export function detectExternalLinkProvider(rawUrl: string): ExternalArtifactLinkProvider | null {
  const parsed = parseExternalHttpUrl(rawUrl)
  if (!parsed) {
    return null
  }
  const hostname = parsed.hostname.toLowerCase()
  if (matchesHost(hostname, OPENAI_HOSTS)) {
    return 'openai'
  }
  if (matchesHost(hostname, CLAUDE_HOSTS)) {
    return 'claude'
  }
  if (matchesHost(hostname, GITHUB_HOSTS)) {
    return 'github'
  }
  return 'web'
}

export function getExternalProviderLabel(provider: ExternalArtifactLinkProvider): string {
  switch (provider) {
    case 'openai':
      return 'OpenAI'
    case 'claude':
      return 'Claude'
    case 'github':
      return 'GitHub'
    case 'web':
      return 'Web'
  }
}

export function suggestTitleFromExternalUrl(
  rawUrl: string,
  provider?: ExternalArtifactLinkProvider | null
): string {
  const parsed = parseExternalHttpUrl(rawUrl)
  const resolvedProvider = provider ?? (parsed ? detectExternalLinkProvider(parsed.href) : null)
  if (!parsed || !resolvedProvider) {
    return 'Shared link'
  }
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
  const segments = parsed.pathname.split('/').filter(Boolean)

  if (resolvedProvider === 'openai') {
    return segments[0] === 'share' ? 'ChatGPT shared conversation' : 'OpenAI shared link'
  }
  if (resolvedProvider === 'claude') {
    const isArtifact =
      host === 'claude.site' ||
      host.endsWith('.claude.site') ||
      segments.includes('artifacts') ||
      segments.includes('public')
    return isArtifact ? 'Claude shared artifact' : 'Claude shared link'
  }
  if (resolvedProvider === 'github') {
    if (segments.length >= 2) {
      return `${segments[0]}/${segments[1]}`
    }
    return 'GitHub link'
  }
  const tail = segments.at(-1)
  if (tail && tail.length <= 48) {
    const readable = decodeURIComponent(tail).replace(/[-_]+/g, ' ').trim()
    if (readable) {
      return `${host} — ${readable}`
    }
  }
  return host
}

function resolveStorage(storage?: Storage): Storage | null {
  if (storage) {
    return storage
  }
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

function isStoredExternalLink(value: unknown): value is ExternalArtifactLink {
  if (!value || typeof value !== 'object') {
    return false
  }
  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.id === 'string' &&
    candidate.id.length > 0 &&
    typeof candidate.title === 'string' &&
    typeof candidate.url === 'string' &&
    typeof candidate.provider === 'string' &&
    (candidate.provider === 'openai' ||
      candidate.provider === 'claude' ||
      candidate.provider === 'github' ||
      candidate.provider === 'web') &&
    typeof candidate.summary === 'string' &&
    typeof candidate.createdAt === 'string'
  )
}

function persistExternalLinks(links: readonly ExternalArtifactLink[], storage?: Storage): void {
  const target = resolveStorage(storage)
  if (!target) {
    return
  }
  try {
    target.setItem(EXTERNAL_ARTIFACT_LINKS_STORAGE_KEY, JSON.stringify(links))
  } catch {
    // Ignore quota or private-browsing storage errors.
  }
}

export function listExternalArtifactLinks(storage?: Storage): ExternalArtifactLink[] {
  const target = resolveStorage(storage)
  if (!target) {
    return []
  }
  try {
    const raw = target.getItem(EXTERNAL_ARTIFACT_LINKS_STORAGE_KEY)
    if (!raw) {
      return []
    }
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) {
      return []
    }
    return parsed
      .filter(isStoredExternalLink)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
  } catch {
    return []
  }
}

export function addExternalArtifactLink(
  input: AddExternalArtifactLinkInput,
  storage?: Storage
): ExternalArtifactLink {
  const parsed = parseExternalHttpUrl(input.url)
  const provider = parsed ? detectExternalLinkProvider(parsed.href) : null
  if (!parsed || !provider) {
    throw new Error('Enter a valid http:// or https:// URL.')
  }
  const title = input.title?.trim() || suggestTitleFromExternalUrl(parsed.href, provider)
  const record: ExternalArtifactLink = {
    id: `ext_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    title,
    url: parsed.href,
    provider,
    summary: input.summary?.trim() ?? '',
    createdAt: new Date().toISOString(),
    ...(input.publishedResourceId ? { publishedResourceId: input.publishedResourceId } : {})
  }
  const existing = listExternalArtifactLinks(storage)
  persistExternalLinks([record, ...existing], storage)
  return record
}

export function removeExternalArtifactLink(id: string, storage?: Storage): ExternalArtifactLink[] {
  const next = listExternalArtifactLinks(storage).filter((entry) => entry.id !== id)
  persistExternalLinks(next, storage)
  return next
}
