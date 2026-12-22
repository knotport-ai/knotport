// Calendar, Reminders and Contacts on this Mac for an attached agent. The broker that serves bots runs
// these too; what differs is the one confirmation: a write reaches the broker only once the owner has
// approved it in Needs you, so the Mac asks no second time.
import {
  AppleOperation,
  appleResult,
  appleSourceOf,
  AppleStatusSchema,
  type AppleJob,
  type AppleSource
} from '../../shared/bots/apple-events'
import type { Validate } from '../apple-events/apple-broker'
import { externalClientPrincipalKey } from '../context-adapters/connector-grant-store'
import type { ContextIndexDb } from '../context-adapters/context-index-db'
import type { ExternalClient } from './external-client-store'

export type HubAppleRoute = (job: AppleJob, validate: Validate) => Promise<unknown>

const UNAVAILABLE =
  'Apple access needs Knotport open on a Mac with macOS 14 or later, and macOS to allow it.'

/** The owner can detach the agent or turn the source off while a job runs. */
const stillAllowed =
  (db: ContextIndexDb, client: Pick<ExternalClient, 'id'>, source: AppleSource): Validate =>
  async () => {
    const grant = db.grants.find(externalClientPrincipalKey(client.id), source)
    const current = db.externalClients.get(client.id)
    if (!current || current.revokedAt !== null || !grant || grant.mode === 'off') {
      throw new Error('This agent may no longer use this Apple source.')
    }
  }

/** Runs one operation. `approvalId`: the approval of a write, which also keys it, so it lands once. */
export async function runHubApple(
  route: HubAppleRoute | undefined,
  db: ContextIndexDb,
  client: Pick<ExternalClient, 'id' | 'label'>,
  params: Record<string, unknown>,
  approvalId?: string
): Promise<unknown> {
  if (!route) {
    throw new Error(UNAVAILABLE)
  }
  const operation = AppleOperation.parse({
    ...params,
    ...(approvalId ? { idempotencyKey: approvalId, scope: 'this' } : {})
  })
  const source = appleSourceOf(operation)
  const answer = await route(
    {
      botId: externalClientPrincipalKey(client.id),
      botName: client.label,
      source,
      operation,
      ...(approvalId ? { ownerApproved: true as const } : {})
    },
    stillAllowed(db, client, source)
  )
  return appleResult(operation, answer)
}

/** Whether macOS already lets Knotport use the source. It is only asked, never prompted. */
export async function appleSourceAuthorized(
  route: HubAppleRoute | undefined,
  source: AppleSource
): Promise<boolean> {
  if (!route) {
    return false
  }
  const status = await route(
    { botId: externalClientPrincipalKey('none'), botName: 'Knotport', source },
    async () => undefined
  ).catch(() => null)
  return AppleStatusSchema.safeParse(status).data?.authorization === 'fullAccess'
}
