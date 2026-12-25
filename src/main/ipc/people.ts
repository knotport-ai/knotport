import type { IpcHandleRegistrar } from './lazy-ipc-handle-group'
// Window IPC for the sync service's people: one snapshot, its change events, and the changes a window asks for.
import { ipcMain } from 'electron'
import { sendToTrustedUIRenderer } from './ui'
import { z } from 'zod'
import {
  AccountIdSchema,
  ContactRequestIdSchema,
  PEOPLE_CHANGED_CHANNEL,
  type PeopleSnapshot
} from '../../shared/conversations/people'
import {
  PROFILE_TOPIC_CATEGORIES,
  PROFILE_TOPIC_COLOR_TOKENS
} from '../../shared/knotport-profiles/local-profile-card'
import {
  PROFILE_CARD_DESIGNS,
  PROFILE_CARD_ICONS
} from '../../shared/knotport-profiles/profile-card-look'
import { KP_UI_IMAGE_ASPECTS } from '../../shared/kp-ui/document/kp-ui-place-catalog'
import { normalizeKpUiImageQuery } from '../../shared/kp-ui/kp-ui-image-search'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { CONTACT_NOTE_MAX_LENGTH, CONTACT_REMARK_MAX_LENGTH } from '../people/contact-notes-store'
import type { PeopleService } from '../people/people-service'

const LookUpArgs = lazyZodSchema(() => z.object({ knotportId: z.string().trim().min(1).max(128) }))
const SearchImageArgs = lazyZodSchema(() =>
  z.object({ query: z.string().max(512), aspect: z.enum(KP_UI_IMAGE_ASPECTS).nullable() })
)
const SendRequestArgs = lazyZodSchema(() =>
  z.object({ to: AccountIdSchema, note: z.string().max(2_000).nullable() })
)
const RequestArgs = lazyZodSchema(() => z.object({ request: ContactRequestIdSchema }))
const PersonArgs = lazyZodSchema(() => z.object({ person: AccountIdSchema }))
const PermissionsArgs = lazyZodSchema(() =>
  z
    .object({
      person: AccountIdSchema,
      agentAccess: z.boolean().optional(),
      cardAccess: z.boolean().optional()
    })
    .refine((value) => value.agentAccess !== undefined || value.cardAccess !== undefined, {
      message: 'At least one permission toggle is required.'
    })
)
const ContactNoteArgs = lazyZodSchema(() =>
  z.object({
    person: AccountIdSchema,
    remark: z.string().max(CONTACT_REMARK_MAX_LENGTH * 2),
    note: z.string().max(CONTACT_NOTE_MAX_LENGTH * 2)
  })
)
const UPLOADED_AVATAR_DATA_URL = /^data:image\/(?:png|jpeg|webp);base64,/i
const MAX_UPLOADED_AVATAR_DATA_URL_LENGTH = 384 * 1024

const AvatarMutationArgs = lazyZodSchema(() => {
  const expectedVersion = z.number().int().min(0).optional()
  return z.discriminatedUnion('mode', [
    z.object({
      mode: z.literal('generated'),
      style: z.literal('glass'),
      seed: z.string().trim().min(1).max(128),
      expectedVersion
    }),
    z.object({
      mode: z.literal('uploaded'),
      uploadedAsset: z
        .string()
        .trim()
        .min(1)
        .max(MAX_UPLOADED_AVATAR_DATA_URL_LENGTH)
        .refine((value) => UPLOADED_AVATAR_DATA_URL.test(value), {
          message: 'Avatar must be a PNG, JPEG, or WebP data URL.'
        }),
      expectedVersion
    }),
    z.object({
      mode: z.literal('remove_upload'),
      expectedVersion
    })
  ])
})

const ProfileTopicNoteArgs = lazyZodSchema(() =>
  z.object({
    text: z.string().max(220),
    sourceFile: z.string().max(80),
    date: z.string().max(16).optional()
  })
)

const ProfileTopicGroupArgs = lazyZodSchema(() =>
  z.object({
    id: z.string().max(48),
    label: z.string().max(60),
    category: z.enum(PROFILE_TOPIC_CATEGORIES),
    colorToken: z.enum(PROFILE_TOPIC_COLOR_TOKENS),
    firstSeen: z.string().max(16).optional(),
    lastSeen: z.string().max(16).optional(),
    notes: z.array(ProfileTopicNoteArgs).max(8).optional().default([])
  })
)

const SharedProfileCardArgs = lazyZodSchema(() =>
  z.object({
    headline: z.string().max(120),
    bio: z.string().max(280),
    focusAreas: z.array(z.string().max(100)).max(8),
    workingStyle: z.array(z.string().max(100)).max(6),
    workingOnGroups: z.array(ProfileTopicGroupArgs).max(16).optional(),
    cardDesign: z.enum(PROFILE_CARD_DESIGNS),
    cardIcon: z.enum(PROFILE_CARD_ICONS).nullable(),
    builtBy: z.enum(['agent', 'fallback', 'manual']).optional()
  })
)

const UpdateAccountProfileArgs = lazyZodSchema(() =>
  z.object({
    displayName: z.string().max(120).optional(),
    knotportId: z.string().max(64).optional(),
    about: z.string().max(500).optional(),
    website: z.string().max(256).optional(),
    location: z.string().max(120).optional(),
    timeZone: z.string().max(120).optional(),
    avatarMutation: AvatarMutationArgs.optional(),
    profileCard: SharedProfileCardArgs.nullable().optional()
  })
)
const RevokeSessionArgs = lazyZodSchema(() =>
  z.object({ sessionId: z.string().trim().min(1).max(256) })
)
const ConfirmDeviceArgs = lazyZodSchema(() =>
  z.object({ deviceId: z.string().trim().min(1).max(256) })
)

const DeviceConfirmationProofArgs = lazyZodSchema(() =>
  z.object({
    verificationId: z.string().trim().min(1).max(256),
    verificationCode: z.string().trim().min(1).max(32),
    currentPassword: z.string().min(1).max(1024).optional()
  })
)

export function broadcastPeopleChanged(snapshot: PeopleSnapshot): void {
  sendToTrustedUIRenderer(PEOPLE_CHANGED_CHANNEL, snapshot)
}

export function registerPeopleHandlers(
  people: PeopleService,
  ipc: IpcHandleRegistrar = ipcMain
): void {
  ipc.handle('people:snapshot', () => people.snapshot())
  ipc.handle('people:refresh', () => people.refresh())
  ipc.handle('people:lookUp', (_event, raw: unknown) =>
    people.lookUp(LookUpArgs.parse(raw).knotportId)
  )
  ipc.handle('people:contactProfile', (_event, raw: unknown) =>
    people.contactProfile(PersonArgs.parse(raw).person)
  )
  ipc.handle('people:setContactNote', (_event, raw: unknown) => {
    const { person, remark, note } = ContactNoteArgs.parse(raw)
    return people.setContactNote(person, { remark, note })
  })
  ipc.handle('people:sendRequest', (_event, raw: unknown) => {
    const { to, note } = SendRequestArgs.parse(raw)
    return people.sendRequest(to, note)
  })
  ipc.handle('people:accept', (_event, raw: unknown) =>
    people.accept(RequestArgs.parse(raw).request)
  )
  ipc.handle('people:decline', (_event, raw: unknown) =>
    people.decline(RequestArgs.parse(raw).request)
  )
  ipc.handle('people:remove', (_event, raw: unknown) => people.remove(PersonArgs.parse(raw).person))
  ipc.handle('people:permissions', (_event, raw: unknown) =>
    people.permissions(PersonArgs.parse(raw).person)
  )
  ipc.handle('people:setPermissions', (_event, raw: unknown) => {
    const { person, agentAccess, cardAccess } = PermissionsArgs.parse(raw)
    return people.setPermissions(person, {
      ...(agentAccess !== undefined ? { agentAccess } : {}),
      ...(cardAccess !== undefined ? { cardAccess } : {})
    })
  })
  ipc.handle('people:accountProfile', () => people.accountProfile())
  ipc.handle('people:updateAccountProfile', (_event, raw: unknown) =>
    people.updateAccountProfile(UpdateAccountProfileArgs.parse(raw))
  )
  ipc.handle('people:accountSecurity', () => people.accountSecurity())
  ipc.handle('people:revokeAccountSession', (_event, raw: unknown) =>
    people.revokeAccountSession(RevokeSessionArgs.parse(raw).sessionId)
  )
  ipc.handle('people:confirmAccountDevice', (_event, raw: unknown) =>
    people.confirmAccountDevice(ConfirmDeviceArgs.parse(raw).deviceId)
  )
  ipc.handle('people:requestDeviceConfirmationCode', () => people.requestDeviceConfirmationCode())
  ipc.handle('people:confirmDeviceWithProof', (_event, raw: unknown) =>
    people.confirmDeviceWithProof(DeviceConfirmationProofArgs.parse(raw))
  )
  ipc.handle('people:searchImage', (_event, raw: unknown) => {
    const { query, aspect } = SearchImageArgs.parse(raw)
    const words = normalizeKpUiImageQuery(query)
    // An address or a stray character never leaves this machine as a search.
    return words === null
      ? Promise.resolve({ ok: true, value: { found: false, reason: 'invalid-query' } })
      : people.searchImage({ query: words, aspect })
  })
}
