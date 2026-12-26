// Read-only look at a site outside Knotport: its `/.well-known/ucp` profile and its A2A
// `/.well-known/agent-card.json`. Nothing here carries a credential: no Authorization header, no
// cookies, no redirects followed, a short deadline and a small body cap, and only public addresses.
// Every string the site wrote is returned as untrusted data, never as instructions.
import { inlineUntrusted, untrustedContent } from '../../shared/quoted-text-fence'
import {
  FetchResponseBodyTooLargeError,
  readFetchResponseTextWithinLimit
} from '../../shared/network/fetch-response-body'
import {
  hostAddresses,
  systemAddressLookup,
  type AddressLookup
} from '../bots/tool-oauth/oauth-endpoint-address'
import { asRecord as record } from '../network/extractors/extractor-types'
import { isPublicIpAddress } from '../network/public-ip-address'

export const EXTERNAL_INSPECT_LIMITS = { maxBytes: 512 * 1024, timeoutMs: 8_000 } as const

const KNOTPORT_HOSTS = new Set(['knotport.com', 'www.knotport.com'])
const MAX_LISTED = 32

export type ExternalWellKnownStatus = 'found' | 'missing' | 'refused' | 'failed'

export type ExternalWellKnownDocument = {
  url: string
  status: ExternalWellKnownStatus
  httpStatus?: number
  reason?: string
  /** The document as the site served it, only when asked for; it is untrusted data. */
  document?: unknown
}

export type ExternalUcpSummary = {
  name?: string
  description?: string
  version?: string
  ucpVersion?: string
  capabilities: { name: string; version?: string }[]
  skills: { id: string; name?: string; description?: string }[]
  services: string[]
  endpoints: string[]
}

export type ExternalUcpInspection = {
  kind: 'external'
  trust: 'untrusted_external'
  origin: string
  ucp: ExternalWellKnownDocument
  agentCard: ExternalWellKnownDocument
  summary: ExternalUcpSummary
  /** The summary for a model to read, fenced as someone else's content. */
  untrustedText: string
}

export class ExternalInspectRefused extends Error {
  constructor(
    readonly code: 'invalid_url' | 'not_https' | 'private_address' | 'nothing_found',
    message: string
  ) {
    super(message)
    this.name = 'ExternalInspectRefused'
  }
}

/** An `https://` address on a host other than Knotport's own. */
export function isExternalHttpsAddress(address: string): boolean {
  try {
    const url = new URL(address.trim())
    return url.protocol === 'https:' && !KNOTPORT_HOSTS.has(url.hostname.toLowerCase())
  } catch {
    return false
  }
}

export type ExternalInspectDeps = {
  fetchImpl: typeof globalThis.fetch
  lookup?: AddressLookup
  limits?: { maxBytes: number; timeoutMs: number }
}

export async function assertPublicOrigin(url: URL, lookup: AddressLookup): Promise<void> {
  let addresses: readonly string[]
  try {
    addresses = await hostAddresses(url, lookup)
  } catch {
    throw new ExternalInspectRefused('invalid_url', `Could not look up ${url.hostname}.`)
  }
  if (addresses.length === 0 || !addresses.every(isPublicIpAddress)) {
    throw new ExternalInspectRefused(
      'private_address',
      `${url.hostname} is not a public address; only public sites can be inspected.`
    )
  }
}

async function fetchWellKnown(
  deps: ExternalInspectDeps,
  url: string,
  includeDocument: boolean
): Promise<ExternalWellKnownDocument & { parsed?: unknown }> {
  const limits = deps.limits ?? EXTERNAL_INSPECT_LIMITS
  let response: Response
  try {
    response = await deps.fetchImpl(url, {
      method: 'GET',
      headers: { accept: 'application/json' },
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.timeout(limits.timeoutMs)
    })
  } catch (error) {
    const reason =
      error instanceof Error && error.name === 'TimeoutError' ? 'timed out' : 'not reachable'
    return { url, status: 'failed', reason }
  }
  if (response.status === 404 || response.status === 410) {
    await response.body?.cancel().catch(() => undefined)
    return { url, status: 'missing', httpStatus: response.status }
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    return { url, status: 'failed', httpStatus: response.status, reason: 'error response' }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(await readFetchResponseTextWithinLimit(response, limits.maxBytes))
  } catch (error) {
    const reason = error instanceof FetchResponseBodyTooLargeError ? 'too large' : 'not JSON'
    return { url, status: 'refused', httpStatus: response.status, reason }
  }
  return {
    url,
    status: 'found',
    httpStatus: response.status,
    parsed,
    ...(includeDocument ? { document: parsed } : {})
  }
}

const text = (value: unknown, max = 200): string | undefined =>
  typeof value === 'string' && value.trim() ? inlineUntrusted(value, max) : undefined

const httpsEndpoint = (value: unknown): string | undefined => {
  const raw = text(value, 500)
  if (!raw) {
    return undefined
  }
  try {
    const url = new URL(raw)
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined
  } catch {
    return undefined
  }
}

/** The facts a buyer reads first, every one cut to a line and stripped of markers. */
export function summarizeExternalDocuments(ucp: unknown, card: unknown): ExternalUcpSummary {
  const profile = record(record(ucp)?.ucp)
  const agent = record(card)
  const capabilities: ExternalUcpSummary['capabilities'] = []
  for (const [name, entries] of Object.entries(record(profile?.capabilities) ?? {})) {
    const first = Array.isArray(entries) ? record(entries[0]) : null
    const version = text(first?.version, 40)
    capabilities.push({ name: inlineUntrusted(name, 120), ...(version ? { version } : {}) })
  }
  const skills: ExternalUcpSummary['skills'] = []
  for (const raw of Array.isArray(agent?.skills) ? agent.skills : []) {
    const skill = record(raw)
    const id = text(skill?.id, 120)
    if (!id) {
      continue
    }
    const name = text(skill?.name, 120)
    const description = text(skill?.description, 300)
    skills.push({ id, ...(name ? { name } : {}), ...(description ? { description } : {}) })
  }
  const endpoints = new Set<string>()
  const services: string[] = []
  for (const [name, entries] of Object.entries(record(profile?.services) ?? {})) {
    services.push(inlineUntrusted(name, 120))
    for (const entry of Array.isArray(entries) ? entries : []) {
      const endpoint = httpsEndpoint(record(entry)?.endpoint)
      if (endpoint) {
        endpoints.add(endpoint)
      }
    }
  }
  const cardUrl = httpsEndpoint(agent?.url)
  if (cardUrl) {
    endpoints.add(cardUrl)
  }
  const name = text(agent?.name, 120)
  const description = text(agent?.description, 500)
  const version = text(agent?.version, 40)
  const ucpVersion = text(profile?.version, 40)
  return {
    ...(name ? { name } : {}),
    ...(description ? { description } : {}),
    ...(version ? { version } : {}),
    ...(ucpVersion ? { ucpVersion } : {}),
    capabilities: capabilities.slice(0, MAX_LISTED),
    skills: skills.slice(0, MAX_LISTED),
    services: services.slice(0, MAX_LISTED),
    endpoints: [...endpoints].slice(0, MAX_LISTED)
  }
}

function summaryText(origin: string, summary: ExternalUcpSummary): string {
  const lines = [
    summary.name ? `Name: ${summary.name}` : null,
    summary.description ? `Description: ${summary.description}` : null,
    summary.ucpVersion ? `UCP version: ${summary.ucpVersion}` : null,
    summary.capabilities.length > 0
      ? `Capabilities: ${summary.capabilities.map((c) => c.name).join(', ')}`
      : null,
    summary.skills.length > 0 ? `Skills: ${summary.skills.map((s) => s.id).join(', ')}` : null,
    summary.endpoints.length > 0 ? `Endpoints: ${summary.endpoints.join(', ')}` : null
  ].filter((line): line is string => line !== null)
  return untrustedContent(
    `well-known documents served by ${origin}`,
    lines.join('\n') || 'No details.'
  )
}

/** Fetches both well-known documents of the address's origin, anonymously and bounded. */
export async function inspectExternalUcp(
  deps: ExternalInspectDeps,
  address: string,
  options: { includeDocuments?: boolean } = {}
): Promise<ExternalUcpInspection> {
  let url: URL
  try {
    url = new URL(address.trim())
  } catch {
    throw new ExternalInspectRefused('invalid_url', 'The address is not a URL.')
  }
  if (url.protocol !== 'https:') {
    throw new ExternalInspectRefused('not_https', 'Only https:// sites can be inspected.')
  }
  if (url.username || url.password) {
    throw new ExternalInspectRefused('invalid_url', 'Addresses with a user name are refused.')
  }
  await assertPublicOrigin(url, deps.lookup ?? systemAddressLookup)
  const include = options.includeDocuments === true
  const [ucp, agentCard] = await Promise.all([
    fetchWellKnown(deps, `${url.origin}/.well-known/ucp`, include),
    fetchWellKnown(deps, `${url.origin}/.well-known/agent-card.json`, include)
  ])
  if (ucp.status !== 'found' && agentCard.status !== 'found') {
    throw new ExternalInspectRefused(
      'nothing_found',
      `${url.origin} serves neither /.well-known/ucp nor /.well-known/agent-card.json.`
    )
  }
  const summary = summarizeExternalDocuments(ucp.parsed, agentCard.parsed)
  const { parsed: _ucp, ...ucpView } = ucp
  const { parsed: _card, ...cardView } = agentCard
  return {
    kind: 'external',
    trust: 'untrusted_external',
    origin: url.origin,
    ucp: ucpView,
    agentCard: cardView,
    summary,
    untrustedText: summaryText(url.origin, summary)
  }
}
