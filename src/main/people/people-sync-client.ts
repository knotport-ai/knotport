// The sync service's people routes. A refusal throws a PeopleRequestError with the service's error code,
// and its 401 is what makes the caller refresh the token.
import type {
  AccountId,
  ContactPermissions,
  ContactPermissionsPatch,
  ContactProfileDetails,
  ContactRemark,
  ContactRequest,
  ContactRequestId,
  PeopleAccountProfile,
  PeopleAccountProfilePatch,
  PeopleAccountSecurityOverview,
  Person,
  Presence,
  SentContactRequest
} from '../../shared/conversations/people'
import {
  accountProfilePatchBody,
  contactPermissionsBody,
  contactRemarkBody,
  contactRequestBody,
  parseAccount,
  parseAccountProfile,
  parseAccountSecurityOverview,
  parseContactPermissions,
  parseContactProfile,
  parseContactRemark,
  parseContactRequests,
  parseContacts,
  parsePermissionsDetailsList,
  parsePermissionsList,
  parsePresence,
  parseSentContactRequest,
  parseServiceError,
  parseServiceErrorMessage,
  type ContactRemarkWrite,
  type ContactRow
} from '../../shared/conversations/people-wire'
import { KnotportCloudRequestError } from '../knotport-profiles/cloud-auth/profile-cloud-client'
import { parseRetryAfterHeaderMs } from '../../shared/network/retry-after-header'
import { cancelUnreadResponseBody } from '../lib/unread-response-body'
import { deviceConfirmationRoutes } from './people-device-confirmation-client'
import { inviteCloudRoutes } from './invites/invite-cloud-routes'
import { nearbyCloudRoutes } from './nearby/nearby-cloud'
import { visualSearchRoutes } from './visual-search-client'

export type SyncAuth = { baseUrl: string; accessToken: string }

export class PeopleRequestError extends KnotportCloudRequestError {
  constructor(
    statusCode: number,
    errorCode: string | undefined,
    public readonly retryAfterSeconds: number | null,
    public readonly serverMessage: string | null = null
  ) {
    super(statusCode, errorCode)
    this.name = 'PeopleRequestError'
  }
}

const REQUEST_TIMEOUT_MS = 15_000

function retryAfterHeader(response: Response): number | null {
  const delayMs = parseRetryAfterHeaderMs(
    response.headers.get('retry-after'),
    Number.MAX_SAFE_INTEGER
  )
  return delayMs === null ? null : Math.ceil(delayMs / 1_000)
}

async function readJson(response: Response): Promise<unknown> {
  if (!response.headers.get('content-type')?.toLowerCase().includes('application/json')) {
    await cancelUnreadResponseBody(response)
    return null
  }
  return response.json().catch(() => null)
}

export type PeopleSyncClient = ReturnType<typeof peopleSyncClient>

export function peopleSyncClient(fetch: typeof globalThis.fetch) {
  async function call(
    auth: SyncAuth,
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown
  ): Promise<unknown> {
    const authorization = `Bearer ${auth.accessToken}`
    const response = await fetch(`${auth.baseUrl}${path}`, {
      method,
      ...(body === undefined
        ? { headers: { authorization } }
        : {
            headers: { authorization, 'content-type': 'application/json' },
            body: JSON.stringify(body)
          }),
      // A redirect could carry the token to another host.
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    })
    if (!response.ok) {
      const rawBody = await readJson(response)
      const { code, retryAfterSeconds } = parseServiceError(rawBody)
      const headerSeconds = retryAfterHeader(response)
      throw new PeopleRequestError(
        response.status,
        code ?? undefined,
        // Respect both server pacing hints when they differ.
        headerSeconds === null
          ? retryAfterSeconds
          : Math.max(headerSeconds, retryAfterSeconds ?? 0),
        parseServiceErrorMessage(rawBody)
      )
    }
    return readJson(response)
  }
  const id = encodeURIComponent

  return {
    nearby: nearbyCloudRoutes(call),
    invites: inviteCloudRoutes(call),
    visuals: visualSearchRoutes(call),
    me: async (auth: SyncAuth): Promise<Person> =>
      parseAccount(await call(auth, 'GET', '/v1/cloud/auth/me')),
    accountProfile: async (auth: SyncAuth): Promise<PeopleAccountProfile> =>
      parseAccountProfile(await call(auth, 'GET', '/v1/cloud/auth/me')),
    updateAccountProfile: async (
      auth: SyncAuth,
      patch: PeopleAccountProfilePatch
    ): Promise<PeopleAccountProfile> =>
      parseAccountProfile(
        await call(auth, 'PATCH', '/v1/cloud/auth/me', accountProfilePatchBody(patch))
      ),
    accountSecurity: async (auth: SyncAuth): Promise<PeopleAccountSecurityOverview> => {
      try {
        return parseAccountSecurityOverview(await call(auth, 'GET', '/v1/cloud/account/security'))
      } catch (error) {
        if (
          error instanceof PeopleRequestError &&
          (error.statusCode === 404 || error.statusCode === 405 || error.statusCode === 501)
        ) {
          return { available: false }
        }
        throw error
      }
    },
    revokeAccountSession: async (
      auth: SyncAuth,
      sessionId: string
    ): Promise<{ available: boolean }> => {
      try {
        await call(auth, 'DELETE', `/v1/cloud/auth/app/sign-ins/${id(sessionId)}`)
        return { available: true }
      } catch (error) {
        if (
          error instanceof PeopleRequestError &&
          (error.statusCode === 404 || error.statusCode === 405 || error.statusCode === 501)
        ) {
          return { available: error.errorCode === 'not_found' }
        }
        throw error
      }
    },
    confirmAccountDevice: async (
      auth: SyncAuth,
      deviceId: string
    ): Promise<{ available: boolean; confirmed: boolean }> => {
      try {
        await call(auth, 'POST', `/v1/cloud/account/security/devices/${id(deviceId)}/confirm`)
        return { available: true, confirmed: true }
      } catch (error) {
        if (
          error instanceof PeopleRequestError &&
          (error.statusCode === 404 || error.statusCode === 405 || error.statusCode === 501)
        ) {
          return { available: error.errorCode === 'device_not_found', confirmed: false }
        }
        throw error
      }
    },
    ...deviceConfirmationRoutes(call),
    /** By the handle or number a person shares, or by account id. */
    lookUp: async (auth: SyncAuth, knotportId: string): Promise<Person> =>
      parseAccount(await call(auth, 'GET', `/v1/cloud/accounts/${id(knotportId)}/profile`)),
    /** Detailed contact profile including cardAccess and shared Profile Card when permitted. */
    contactProfile: async (auth: SyncAuth, personId: AccountId): Promise<ContactProfileDetails> =>
      parseContactProfile(await call(auth, 'GET', `/v1/cloud/accounts/${id(personId)}/profile`)),
    contacts: async (auth: SyncAuth): Promise<ContactRow[]> =>
      parseContacts(await call(auth, 'GET', '/v1/cloud/contacts')),
    requests: async (auth: SyncAuth): Promise<ContactRequest[]> =>
      parseContactRequests(await call(auth, 'GET', '/v1/cloud/contacts/requests')),
    sendRequest: async (
      auth: SyncAuth,
      to: AccountId,
      note: string | null
    ): Promise<SentContactRequest> =>
      parseSentContactRequest(
        await call(auth, 'POST', '/v1/cloud/contacts/requests', contactRequestBody(to, note))
      ),
    accept: async (auth: SyncAuth, request: ContactRequestId): Promise<void> => {
      await call(auth, 'POST', `/v1/cloud/contacts/requests/${id(request)}/accept`)
    },
    decline: async (auth: SyncAuth, request: ContactRequestId): Promise<void> => {
      await call(auth, 'POST', `/v1/cloud/contacts/requests/${id(request)}/reject`)
    },
    remove: async (auth: SyncAuth, person: AccountId): Promise<void> => {
      await call(auth, 'DELETE', `/v1/cloud/contacts/${id(person)}`)
    },
    permissions: async (auth: SyncAuth, person: AccountId): Promise<ContactPermissions> =>
      parseContactPermissions(
        await call(auth, 'GET', `/v1/cloud/contacts/${id(person)}/permissions`)
      ),
    /** Use my agent for everyone restricted in any way; the rest are allowed. */
    permissionsList: async (auth: SyncAuth): Promise<Partial<Record<AccountId, boolean>>> =>
      parsePermissionsList(await call(auth, 'GET', '/v1/cloud/contacts/permissions')),
    permissionsDetailsList: async (
      auth: SyncAuth
    ): Promise<{
      agentAccess: Partial<Record<AccountId, boolean>>
      cardAccess: Partial<Record<AccountId, boolean>>
    }> => parsePermissionsDetailsList(await call(auth, 'GET', '/v1/cloud/contacts/permissions')),
    setPermissions: async (
      auth: SyncAuth,
      person: AccountId,
      patch: boolean | ContactPermissionsPatch
    ): Promise<ContactPermissions> =>
      parseContactPermissions(
        await call(
          auth,
          'PUT',
          `/v1/cloud/contacts/${id(person)}/permissions`,
          contactPermissionsBody(patch)
        )
      ),
    setRemark: async (
      auth: SyncAuth,
      person: AccountId,
      write: ContactRemarkWrite
    ): Promise<ContactRemark & { accountId: AccountId }> =>
      parseContactRemark(
        await call(auth, 'PUT', `/v1/cloud/contacts/${id(person)}/remark`, contactRemarkBody(write))
      ),
    goOnline: async (auth: SyncAuth): Promise<void> => {
      await call(auth, 'POST', '/v1/cloud/presence/online')
    },
    heartbeat: async (auth: SyncAuth): Promise<void> => {
      await call(auth, 'POST', '/v1/cloud/presence/heartbeat')
    },
    goOffline: async (auth: SyncAuth): Promise<void> => {
      await call(auth, 'POST', '/v1/cloud/presence/offline')
    },
    presence: async (auth: SyncAuth): Promise<Partial<Record<AccountId, Presence>>> =>
      parsePresence(await call(auth, 'GET', '/v1/cloud/presence/contacts'))
  }
}
