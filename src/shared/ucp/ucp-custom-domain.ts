// Custom domain hostname normalization, strict DNS validation, DNS record generation,
// and structured Agent handoff brief builder for Knotport Network resources.

export const DEFAULT_CUSTOM_DOMAIN_DNS_TARGET = 'network.knotport.ai'
export const CUSTOM_DOMAIN_TXT_SUBDOMAIN_PREFIX = '_knotport'
export const CUSTOM_DOMAIN_VERIFY_PREFIX = 'knotport-verify='

const MAX_DOMAIN_LEN = 253
const MAX_LABEL_LEN = 63
const RESERVED_DOMAIN_SUFFIXES = new Set([
  'localhost',
  'local',
  'internal',
  'invalid',
  'knotport.com',
  'knotport.ai'
])
const IPV4_RE = /^\d{1,3}(?:\.\d{1,3}){3}$/
const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/

/**
 * Cleans user input by trimming whitespace, stripping leading `http://` / `https://`,
 * stripping trailing slashes, and lowercasing.
 */
export function sanitizeCustomDomainInput(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) {
    return ''
  }
  const withoutScheme = trimmed.replace(/^https?:\/\//i, '')
  const withoutTrailingSlashes = withoutScheme.replace(/\/+$/, '')
  return withoutTrailingSlashes.toLowerCase()
}

export type CustomDomainValidationResult =
  | { ok: true; domain: string }
  | { ok: false; error: string }

/** Strictly validates a bare DNS hostname for custom domain binding. */
export function validateCustomDomainHostname(raw: string): CustomDomainValidationResult {
  const normalized = sanitizeCustomDomainInput(raw)
  if (!normalized) {
    return { ok: false, error: 'Enter a domain hostname such as store.yourdomain.com.' }
  }
  if (
    normalized.includes('://') ||
    normalized.includes('/') ||
    normalized.includes('\\') ||
    normalized.includes(':') ||
    normalized.includes('?') ||
    normalized.includes('#') ||
    normalized.includes('@') ||
    normalized.includes('*') ||
    /\s/.test(normalized)
  ) {
    return {
      ok: false,
      error:
        'Enter a bare hostname without paths, ports, or spaces (for example, store.yourdomain.com).'
    }
  }
  if (normalized.startsWith('.') || normalized.endsWith('.') || normalized.includes('..')) {
    return { ok: false, error: 'Domain cannot contain leading, trailing, or consecutive dots.' }
  }
  if (normalized.length > MAX_DOMAIN_LEN) {
    return { ok: false, error: 'Domain must be 253 characters or fewer.' }
  }
  if (IPV4_RE.test(normalized) || normalized.includes('[')) {
    return { ok: false, error: 'Use a DNS hostname instead of an IP address.' }
  }

  const labels = normalized.split('.')
  if (labels.length < 2) {
    return {
      ok: false,
      error: 'Include a domain and top-level domain (for example, store.yourdomain.com).'
    }
  }

  for (const label of labels) {
    if (label.length === 0 || label.length > MAX_LABEL_LEN || !LABEL_RE.test(label)) {
      return {
        ok: false,
        error: 'Use only lowercase letters, digits, hyphens, and dots in the hostname.'
      }
    }
  }

  const tld = labels.at(-1) ?? ''
  const validTld =
    (tld.length >= 2 && /^[a-z]+$/.test(tld)) || (tld.startsWith('xn--') && tld.length >= 6)
  if (!validTld) {
    return { ok: false, error: 'Domain must end with a valid top-level domain.' }
  }

  for (const reserved of RESERVED_DOMAIN_SUFFIXES) {
    if (normalized === reserved || normalized.endsWith(`.${reserved}`)) {
      return { ok: false, error: `"${normalized}" cannot be used as a custom domain.` }
    }
  }

  return { ok: true, domain: normalized }
}

export type CustomDomainDnsRecords = {
  domain: string
  cnameHost: string
  cnameTarget: string
  txtHost: string
  txtValue: string
  hasExactToken: boolean
}

export function buildCustomDomainDnsRecords(
  domain: string,
  options?: {
    dnsTarget?: string | null
    verificationToken?: string | null
  }
): CustomDomainDnsRecords {
  const cleanDomain = sanitizeCustomDomainInput(domain)
  const cnameTarget =
    options?.dnsTarget?.trim().replace(/\.+$/, '').toLowerCase() || DEFAULT_CUSTOM_DOMAIN_DNS_TARGET
  const token = options?.verificationToken?.trim() || null

  return {
    domain: cleanDomain,
    cnameHost: cleanDomain,
    cnameTarget,
    txtHost: `${CUSTOM_DOMAIN_TXT_SUBDOMAIN_PREFIX}.${cleanDomain}`,
    txtValue: token ?? `${CUSTOM_DOMAIN_VERIFY_PREFIX}<generated-on-publish>`,
    hasExactToken: token !== null
  }
}

export type CustomDomainAgentBriefInput = {
  domain: string
  resourceTitle?: string | null
  resourceId?: string | null
  canonicalUri?: string | null
  dnsTarget?: string | null
  verificationToken?: string | null
}

/** Builds a structured brief for handing custom domain DNS setup to an Agent/Bot. */
export function buildCustomDomainAgentBrief(input: CustomDomainAgentBriefInput): string {
  const records = buildCustomDomainDnsRecords(input.domain, {
    dnsTarget: input.dnsTarget,
    verificationToken: input.verificationToken
  })
  const lines = [
    `Configure custom domain DNS for my Knotport Network resource${input.resourceTitle ? ` "${input.resourceTitle}"` : ''}.`,
    '',
    `Custom domain: ${records.domain}`,
    ...(input.canonicalUri ? [`Knotport address: ${input.canonicalUri}`] : []),
    ...(input.resourceId ? [`Resource ID: ${input.resourceId}`] : []),
    '',
    'DNS records to add at my DNS provider (Cloudflare, Route 53, Namecheap, Vercel, etc.):',
    `1. CNAME record`,
    `   - Host / Name: ${records.cnameHost}`,
    `   - Value / Target: ${records.cnameTarget}`,
    `2. TXT verification record`,
    `   - Host / Name: ${records.txtHost}`,
    `   - Value: ${records.txtValue}`,
    '',
    input.resourceId
      ? `After creating the records, verify DNS propagation by running: knotport network verify-domain ${input.resourceId} (or click Verify DNS in Knotport).`
      : 'After publishing and creating the records, verify DNS propagation with `knotport network verify-domain <resource-id>` (or click Verify DNS in Knotport).'
  ]
  return lines.join('\n')
}
