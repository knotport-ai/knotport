// knotport://<linear|github>/link?t=<result>: a connect trip's "Open Knotport", read in main. Kept out of
// src/shared because it checks the result against the cloud contract, which the CLI build cannot reach.
import { CONNECTOR_CONNECT_CODE_PATTERN } from '../../shared/connectors/contract/connect-messages'
import { parseConnectorLinkUrl, type ConnectorLinkDeepLink } from '../../shared/bot-deep-link'

export function parseConnectorLinkDeepLink(value: string): ConnectorLinkDeepLink | null {
  const link = parseConnectorLinkUrl(value)
  return link && CONNECTOR_CONNECT_CODE_PATTERN.test(link.token) ? link : null
}

export function formatConnectorLinkDeepLink({ source, token }: ConnectorLinkDeepLink): string {
  return `knotport://${source}/link?t=${encodeURIComponent(token)}`
}
