import type {
  AccountId,
  ContactLocalNote,
  ContactPermissions,
  ContactProfileDetails,
  ContactRequestId,
  DeviceConfirmationCodeResult,
  DeviceConfirmationProof,
  DeviceProofConfirmationResult,
  PeopleAccountProfile,
  PeopleAccountProfilePatch,
  PeopleAccountSecurityOverview,
  PeopleProfileUpdateResult,
  PeopleResult,
  PeopleSnapshot,
  Person,
  SentContactRequest
} from '../../../shared/conversations/people'
import type { NearbyPeopleApi } from '../../../shared/conversations/nearby-people'
import type { KpUiImageQuery, KpUiImageResult } from '../../../shared/kp-ui/kp-ui-image-search'

/** The sync service's people as this desktop's Knotport account sees them. */
export type PeopleApi = {
  nearby?: NearbyPeopleApi
  snapshot: () => Promise<PeopleSnapshot>
  onChanged: (callback: (snapshot: PeopleSnapshot) => void) => () => void
  /** Reads contacts, requests and presence now instead of at the next poll. */
  refresh: () => Promise<void>
  /** Finds a person by the Knotport ID they shared: a handle or an account number. */
  lookUp: (args: { knotportId: string }) => Promise<PeopleResult<Person>>
  /** Loads a contact's profile details and shared Profile Card (gated by cardAccess). */
  contactProfile: (args: { person: AccountId }) => Promise<PeopleResult<ContactProfileDetails>>
  /** Saves or clears a personal local remark/alias and private note for a contact. */
  setContactNote: (args: {
    person: AccountId
    remark: string
    note: string
  }) => Promise<PeopleResult<ContactLocalNote | null>>
  sendRequest: (args: {
    to: AccountId
    note: string | null
  }) => Promise<PeopleResult<SentContactRequest>>
  accept: (args: { request: ContactRequestId }) => Promise<PeopleResult<void>>
  decline: (args: { request: ContactRequestId }) => Promise<PeopleResult<void>>
  /** Ends the contact for both of you. */
  remove: (args: { person: AccountId }) => Promise<PeopleResult<void>>
  permissions: (args: { person: AccountId }) => Promise<PeopleResult<ContactPermissions>>
  setPermissions: (args: {
    person: AccountId
    agentAccess?: boolean
    cardAccess?: boolean
  }) => Promise<PeopleResult<ContactPermissions>>
  accountProfile: () => Promise<PeopleResult<PeopleAccountProfile>>
  updateAccountProfile: (args: PeopleAccountProfilePatch) => Promise<PeopleProfileUpdateResult>
  accountSecurity: () => Promise<PeopleResult<PeopleAccountSecurityOverview>>
  revokeAccountSession: (args: {
    sessionId: string
  }) => Promise<PeopleResult<{ available: boolean }>>
  confirmAccountDevice: (args: {
    deviceId: string
  }) => Promise<PeopleResult<{ available: boolean; confirmed: boolean }>>
  /** Emails the code that lets this device confirm itself when no trusted device can. */
  requestDeviceConfirmationCode: () => Promise<PeopleResult<DeviceConfirmationCodeResult>>
  confirmDeviceWithProof: (
    args: DeviceConfirmationProof
  ) => Promise<PeopleResult<DeviceProofConfirmationResult>>
  /** A real photo for a chat's SearchImage, found by the account service from a few words. */
  searchImage?: (args: KpUiImageQuery) => Promise<PeopleResult<KpUiImageResult>>
}
