// `/v1/cloud/invites/*`: reading and accepting an invite, and this account's own personal links.
import {
  createPersonalInviteBody,
  parseCreatedPersonalInvite,
  parsePersonalInvite,
  parsePersonalInvites,
  parseRedeemedInvite,
  parseResolvedInvite
} from '../../../shared/invites/invite-wire'
import type { CreatePersonalInviteArgs } from '../../../shared/invites/invite-view'
import type { SyncAuth } from '../people-sync-client'

const ROOT = '/v1/cloud/invites'

export type InviteCloud = ReturnType<typeof inviteCloudRoutes>

export function inviteCloudRoutes(
  call: (
    auth: SyncAuth,
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    body?: unknown
  ) => Promise<unknown>
) {
  return {
    /** Changes nothing and uses nothing up, so it may run as soon as a link opens. */
    resolve: async (auth: SyncAuth, invite: string) =>
      parseResolvedInvite(await call(auth, 'POST', `${ROOT}/resolve`, { invite })),
    redeem: async (auth: SyncAuth, invite: string) =>
      parseRedeemedInvite(await call(auth, 'POST', `${ROOT}/redeem`, { invite })),
    createPersonal: async (auth: SyncAuth, args: CreatePersonalInviteArgs) =>
      parseCreatedPersonalInvite(
        await call(auth, 'POST', `${ROOT}/personal`, createPersonalInviteBody(args))
      ),
    listPersonal: async (auth: SyncAuth) =>
      parsePersonalInvites(await call(auth, 'GET', `${ROOT}/personal`)),
    revokePersonal: async (auth: SyncAuth, inviteId: string) =>
      parsePersonalInvite(
        await call(auth, 'DELETE', `${ROOT}/personal/${encodeURIComponent(inviteId)}`)
      )
  }
}
