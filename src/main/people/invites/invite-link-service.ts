// Invites for the signed-in account. Errors carry the service's reason only, never the link itself.
import type { ConversationId } from '../../../shared/conversations/chat-view'
import type { AccountId } from '../../../shared/conversations/people'
import { inviteErrorOf } from '../../../shared/invites/invite-wire'
import type {
  AcceptedInvite,
  CreatedPersonalInvite,
  CreatePersonalInviteArgs,
  InviteForAccount,
  InvitePreview,
  InviteResult,
  PersonalInvite,
  RedeemedInvite
} from '../../../shared/invites/invite-view'
import type { WithSyncAuth } from '../people-account-ops'
import { PeopleRequestError, type SyncAuth } from '../people-sync-client'
import type { InviteCloud } from './invite-cloud-routes'
import type { SavedInvites } from './saved-invites-slot'

const OFF = { ok: false, error: { kind: 'off' } } as const

export type InviteLinkServicePorts = {
  cloud: InviteCloud
  account: () => string | null
  withAuth: WithSyncAuth
  saved: SavedInvites
  /** Reads contacts and the chat the service named, so it can open at once; null when it named none. */
  onConnected: (person: AccountId, conversationId: ConversationId | null) => Promise<void>
  /** Reads a joined group as it is now into the chat list, before the window opens it. */
  onJoined: (conversationId: ConversationId) => Promise<void>
}

export class InviteLinkService {
  constructor(private readonly ports: InviteLinkServicePorts) {}

  resolve({ invite, accountId }: InviteForAccount): Promise<InviteResult<InvitePreview>> {
    return this.attempt((auth) => this.ports.cloud.resolve(auth, invite), accountId)
  }

  async redeem({ invite, accountId }: InviteForAccount): Promise<InviteResult<RedeemedInvite>> {
    const result = await this.attempt(
      // Forgotten here, before anything else can fail: an account that leaves now drops the answer below.
      (auth) => this.ports.saved.accept(invite, () => this.ports.cloud.redeem(auth, invite)),
      accountId
    )
    if (!result.ok) {
      return result
    }
    // The invite is accepted by now: a failed read only delays its chat, which the window asks for again.
    const redemption = result.value
    const chatVerified =
      redemption.outcome === 'opened' &&
      (await this.readChat(redemption).then(
        () => true,
        () => false
      ))
    return { ok: true, value: { redemption, chatVerified } }
  }

  async prepareChat(args: {
    accountId: AccountId
    accepted: AcceptedInvite
  }): Promise<InviteResult<void>> {
    if (this.ports.account() !== args.accountId) {
      return OFF
    }
    try {
      await this.readChat(args.accepted)
      return { ok: true, value: undefined }
    } catch {
      return { ok: false, error: { kind: 'unreachable' } }
    }
  }

  private readChat(accepted: AcceptedInvite): Promise<void> {
    return accepted.kind === 'personal'
      ? this.ports.onConnected(accepted.accountId, accepted.conversationId)
      : this.ports.onJoined(accepted.conversationId)
  }

  createPersonal(args: CreatePersonalInviteArgs): Promise<InviteResult<CreatedPersonalInvite>> {
    return this.attempt((auth) => this.ports.cloud.createPersonal(auth, args))
  }

  listPersonal(): Promise<InviteResult<PersonalInvite[]>> {
    return this.attempt((auth) => this.ports.cloud.listPersonal(auth))
  }

  revokePersonal(inviteId: string): Promise<InviteResult<PersonalInvite>> {
    return this.attempt((auth) => this.ports.cloud.revokePersonal(auth, inviteId))
  }

  /** `expected` is the account the window asked for; it can lag behind a sign-in. */
  private async attempt<T>(
    call: (auth: SyncAuth) => Promise<T>,
    expected?: AccountId
  ): Promise<InviteResult<T>> {
    const account = this.ports.account()
    if (!account || (expected !== undefined && account !== expected)) {
      return OFF
    }
    try {
      const result = await this.ports.withAuth(call)
      // An answer for the account that just signed out must not reach the next one.
      return result.status === 'ok' && this.ports.account() === account
        ? { ok: true, value: result.value }
        : OFF
    } catch (error) {
      return {
        ok: false,
        error:
          error instanceof PeopleRequestError
            ? inviteErrorOf(error.statusCode, error.errorCode ?? null, error.retryAfterSeconds)
            : { kind: 'unreachable' }
      }
    }
  }
}
