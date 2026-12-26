// Reads one public https document to publish as an artifact (an OpenAPI file, an agent card, a
// manifest). The same rules as the well-known inspector: no credential, no redirect, a deadline,
// a size cap and only public addresses. The text then goes through extraction and preflight.
import { readFetchResponseTextWithinLimit } from '../../shared/network/fetch-response-body'
import { systemAddressLookup, type AddressLookup } from '../bots/tool-oauth/oauth-endpoint-address'
import { assertPublicOrigin, ExternalInspectRefused } from './external-ucp-inspect'

export const ARTIFACT_URL_LIMITS = { maxBytes: 2 * 1024 * 1024, timeoutMs: 15_000 } as const

export async function fetchArtifactUrl(
  deps: { fetchImpl: typeof globalThis.fetch; lookup?: AddressLookup },
  address: string
): Promise<{ text: string; name: string }> {
  let url: URL
  try {
    url = new URL(address.trim())
  } catch {
    throw new ExternalInspectRefused('invalid_url', 'The address is not a URL.')
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    throw new ExternalInspectRefused('not_https', 'Only plain https:// addresses can be published.')
  }
  await assertPublicOrigin(url, deps.lookup ?? systemAddressLookup)
  const response = await deps.fetchImpl(url.href, {
    method: 'GET',
    headers: { accept: 'application/json, application/yaml, text/*;q=0.8' },
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(ARTIFACT_URL_LIMITS.timeoutMs)
  })
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw new ExternalInspectRefused('nothing_found', `${url.origin} answered ${response.status}.`)
  }
  const text = await readFetchResponseTextWithinLimit(response, ARTIFACT_URL_LIMITS.maxBytes)
  const last = url.pathname.split('/').findLast((segment) => segment.length > 0)
  return { text, name: last ? decodeURIComponent(last) : url.hostname }
}
