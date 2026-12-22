// A loopback Knotport Cloud for People specs: the browser sign-in, the first lists, and a chat sync stream
// a spec pushes events into. The app under test runs its own client, store and window unchanged.
import type { ElectronApplication, Page } from '@stablyai/playwright-test'
import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type {
  ConversationSnapshot,
  MessageSnapshot,
  SyncEventSnapshot
} from '../../../../src/shared/conversations/chat-wire'
import type * as z from 'zod'
import type { DiscussionEventWire } from '../../../../src/shared/conversations/discussion'
import type { DelegationSnapshot } from '../../../../src/shared/conversations/delegation-wire'

export type SentMessage = Pick<MessageSnapshot, 'body' | 'client_message_id' | 'mentions'>

export type PeopleCloudState = {
  accountId: string
  displayName: string
  conversations: ConversationSnapshot[]
  messages: MessageSnapshot[]
  delegations: DelegationSnapshot[]
  /** Everything after the first load, in stream order. */
  events: SyncEventSnapshot[]
  /** The discussion's own ledger, oldest first. */
  discussionEvents?: z.input<typeof DiscussionEventWire>[]
  /** What the service does when the person under test moves a discussion, such as `approve`. */
  onDiscussionControl?: (action: string) => DelegationSnapshot
  /** What the service does with a message the person under test sends; it answers with what it stored. */
  onMessage?: (sent: SentMessage) => MessageSnapshot
  /** What the service does with a comment under an item. */
  onComment?: (text: string) => DelegationSnapshot
}

export type PeopleCloud = {
  origin: string
  state: PeopleCloudState
  close: () => Promise<void>
}

const HISTORY_PAGE = 50

type Reply = { status: number; body: unknown } | { redirect: string }
const ok = (body: unknown): Reply => ({ status: 200, body })

async function readBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  for await (const chunk of request) {
    chunks.push(Buffer.from(chunk))
  }
  const text = Buffer.concat(chunks).toString()
  return text ? JSON.parse(text) : {}
}

function sessionOf({ accountId, displayName }: PeopleCloudState): object {
  return {
    accessToken: `access-${randomUUID()}`,
    refreshToken: `refresh-${randomUUID()}`,
    expiresAt: Date.now() + 86_400_000,
    cloud: {
      cloudProfileId: `profile-${accountId}`,
      userId: accountId,
      email: 'person@example.com',
      displayName
    },
    organizations: [],
    capabilities: { flags: {}, refreshedAt: Date.now() }
  }
}

function historyPage(state: PeopleCloudState, url: URL): Reply {
  const before = Number(url.searchParams.get('before_sequence') ?? Number.POSITIVE_INFINITY)
  const limit = Number(url.searchParams.get('limit') ?? HISTORY_PAGE)
  const older = state.messages
    .filter((message) => message.conversation_sequence < before)
    .toSorted((left, right) => left.conversation_sequence - right.conversation_sequence)
  const page = older.slice(-limit)
  const hasMore = older.length > page.length
  return ok({
    messages: page,
    has_more: hasMore,
    next_before_sequence: hasMore ? page[0]!.conversation_sequence : null
  })
}

function replyTo(
  state: PeopleCloudState,
  method: string,
  url: URL,
  body: Record<string, unknown>
): Reply {
  const now = new Date().toISOString()
  const me = { accountId: state.accountId, knotportId: null, displayName: state.displayName }
  const conversationPath = /^\/v2\/chat\/conversations\/([^/]+)(\/\w+)?$/.exec(url.pathname)
  switch (`${method} ${url.pathname}`) {
    case 'GET /v1/desktop/auth/authorize': {
      const back = new URL(url.searchParams.get('redirect_uri')!)
      back.searchParams.set('code', randomUUID())
      back.searchParams.set('state', url.searchParams.get('state')!)
      return { redirect: back.toString() }
    }
    case 'POST /v1/desktop/auth/session':
    case 'POST /v1/desktop/auth/refresh':
      return ok(sessionOf(state))
    case 'GET /v1/cloud/auth/me':
      return ok(me)
    case 'GET /v1/cloud/contacts':
      return ok({ contacts: [] })
    case 'GET /v1/cloud/contacts/requests':
      return ok({ requests: [] })
    case 'GET /v1/cloud/contacts/permissions':
      return ok({ people: [] })
    case 'GET /v1/cloud/presence/contacts':
      return ok({ accounts: [] })
    case 'GET /v2/chat/conversations':
      return ok({
        protocol_version: 2,
        conversations: state.conversations,
        latest_messages: state.messages.slice(-1),
        next_cursor: String(state.events.length),
        last_stream_seq: state.events.length,
        server_time: now
      })
    case 'GET /v2/chat/sync':
      return ok({
        protocol_version: 2,
        events: state.events.slice(Number(url.searchParams.get('cursor') ?? 0)),
        next_cursor: String(state.events.length),
        last_stream_seq: state.events.length,
        has_more: false,
        server_time: now
      })
  }
  if (conversationPath) {
    const [, id, resource] = conversationPath
    const conversation = state.conversations.find((entry) => entry.id === id)
    if (method === 'GET' && resource === undefined) {
      return ok({ conversation })
    }
    if (method === 'GET' && resource === '/messages') {
      return historyPage(state, url)
    }
    if (method === 'GET' && resource === '/delegations') {
      return ok({ delegations: state.delegations })
    }
    if (method === 'GET' && resource === '/bots') {
      return ok({ bots: conversation?.bot_members ?? [] })
    }
    if (method === 'POST' && resource === '/messages' && state.onMessage) {
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the app's own send body.
      return ok({ message: state.onMessage(body as SentMessage) })
    }
    if (method === 'POST' && (resource === '/read' || resource === '/delivered')) {
      const sequence = Number(body.sequence ?? 0)
      return ok({
        cursor: {
          conversation_id: id,
          account_id: state.accountId,
          last_delivered_sequence: sequence,
          last_read_sequence: resource === '/read' ? sequence : 0
        }
      })
    }
  }
  if (
    method === 'GET' &&
    /^\/v2\/chat\/delegations\/[^/]+\/discussion\/events$/.test(url.pathname)
  ) {
    return ok({ events: state.discussionEvents ?? [] })
  }
  const delegationId = /^\/v2\/chat\/delegations\/([^/]+)$/.exec(url.pathname)?.[1]
  const delegation = state.delegations.find((entry) => entry.delegation_id === delegationId)
  if (method === 'GET' && delegation) {
    return ok({ delegation, events: [] })
  }
  if (method === 'POST' && url.pathname.endsWith('/comments') && state.onComment) {
    return ok({ delegation: state.onComment(String(body.body)) })
  }
  const control = /^\/v2\/chat\/delegations\/[^/]+\/discussion\/(\w+)$/.exec(url.pathname)
  if (method === 'POST' && control && state.onDiscussionControl) {
    return ok({ delegation: state.onDiscussionControl(control[1]!) })
  }
  // Realtime and everything else People does not need: the app falls back to polling for sync.
  return { status: 404, body: { error: { code: 'NOT_FOUND', message: 'Not found' } } }
}

export async function startPeopleCloud(state: PeopleCloudState): Promise<PeopleCloud> {
  const answer = async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    const reply = replyTo(state, request.method ?? 'GET', url, await readBody(request))
    if ('redirect' in reply) {
      response.writeHead(302, { location: reply.redirect }).end()
      return
    }
    response
      .writeHead(reply.status, { 'content-type': 'application/json' })
      .end(JSON.stringify(reply.body))
  }
  const server = createServer((request, response) => {
    answer(request, response).catch(() => response.writeHead(500).end())
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('The fixture cloud has no port')
  }
  return {
    origin: `http://127.0.0.1:${address.port}`,
    state,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      })
  }
}

export function peopleCloudEnv(cloud: PeopleCloud): Record<string, string> {
  return {
    KNOTPORT_CLOUD_API_URL: cloud.origin,
    KNOTPORT_CLOUD_CLIENT_ID: 'knotport-desktop',
    KNOTPORT_CLOUD_ALLOW_PLAINTEXT_SESSION: '1'
  }
}

/** Signs in through the app's own browser flow, with the browser replaced by one request. */
export async function signInToPeopleCloud(app: ElectronApplication, page: Page): Promise<void> {
  await app.evaluate(({ shell }) => {
    shell.openExternal = async (url) => {
      void fetch(url).catch(() => {})
    }
  })
  const status = await page.evaluate(
    async () => (await window.api.knotportProfiles.connectCurrent()).status
  )
  if (status !== 'connected') {
    throw new Error(`The fixture sign-in ended as ${status}`)
  }
}
