// A chat as a phone that asks for the presentation reads it, page by page, as the repo keeps it.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { GatewayProbe, GatewayThreadRequest } from '../../../shared/gateway/gateway-network-v1'
import type { DrawnRow } from './gateway-presentation-reading.test-fixture'
import type { GatewayThread } from './gateway-thread-reader'

/** What a phone's own tests read too, so the file is kept as it is there. */
export const presentationThread: {
  about: string
  probe: GatewayProbe
  request: GatewayThreadRequest
  response: GatewayThread
  drawn: DrawnRow[]
  olderRequest: GatewayThreadRequest
  olderResponse: GatewayThread
  /** Both pages as one chat, the older above. */
  joined: DrawnRow[]
  legacyRequest: GatewayThreadRequest
  legacyResponse: GatewayThread
  /** Presentations of `response`'s messages a phone must not draw from, and why. */
  unusable: { why: string; presentation: unknown }[]
} = JSON.parse(
  readFileSync(join(__dirname, '__fixtures__', 'transcript-presentation.json'), 'utf8')
)
