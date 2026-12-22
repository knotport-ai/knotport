import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

import {
  APPLE_FOLDER_LIMIT,
  AppleFolderId,
  AppleFolderSummary,
  appleReadOperations,
  appleReadResult
} from './apple-local-read'

export const APPLE_SOURCES = [
  'apple-calendar',
  'apple-reminders',
  'apple-contacts',
  'selected-folders'
] as const
export type AppleSource = (typeof APPLE_SOURCES)[number]
export function isAppleSource(id: string): id is AppleSource {
  return APPLE_SOURCES.some((source) => source === id)
}
/** What each grant lets a bot do; the Mac still shows every Calendar and Reminders change first. */
export const APPLE_GRANT_MODES = {
  'apple-calendar': 'ask_on_write',
  'apple-reminders': 'ask_on_write',
  'apple-contacts': 'read',
  'selected-folders': 'read'
} as const satisfies Record<AppleSource, string>
export const AppleAuthorizationSchema = lazyZodSchema(() =>
  z.enum(['notDetermined', 'fullAccess', 'writeOnly', 'denied', 'restricted', 'unsupported'])
)
export type AppleAuthorization = z.infer<typeof AppleAuthorizationSchema>
export const AppleStatusSchema = lazyZodSchema(() =>
  z.strictObject({
    authorization: AppleAuthorizationSchema,
    granted: z.boolean(),
    folders: z.array(AppleFolderSummary).max(APPLE_FOLDER_LIMIT).optional()
  })
)
export type AppleStatus = z.infer<typeof AppleStatusSchema>
export const unsupportedApple: AppleStatus = { authorization: 'unsupported', granted: false }
export function appleReady(state: AppleStatus): boolean {
  return (
    state.granted &&
    state.authorization === 'fullAccess' &&
    (!state.folders || state.folders.some((folder) => folder.available))
  )
}

export const AppleAccess = lazyZodSchema(() =>
  z.union([
    z.strictObject({
      botId: z.string().min(1).max(256),
      source: z.enum(APPLE_SOURCES),
      action: z.enum(['status', 'connect', 'disconnect', 'settings'])
    }),
    z.strictObject({
      botId: z.string().min(1).max(256),
      source: z.literal('selected-folders'),
      action: z.literal('addFolder')
    }),
    z.strictObject({
      botId: z.string().min(1).max(256),
      source: z.literal('selected-folders'),
      action: z.literal('removeFolder'),
      folderId: AppleFolderId
    })
  ])
)
export type AppleAccessRequest = z.infer<typeof AppleAccess>

export const AppleOperation = lazyZodSchema(() => {
  const id = z.string().trim().min(1).max(512)
  const date = z.iso
    .datetime({ offset: true })
    .refine((value) => Number.isFinite(Date.parse(value)))
  const timeZone = z
    .string()
    .max(100)
    .refine((zone) => {
      try {
        new Intl.DateTimeFormat('en', { timeZone: zone })
        return true
      } catch {
        return false
      }
    })
  const limit = z.int().min(1).max(100).default(50)
  const write = {
    calendarId: id,
    idempotencyKey: z.string().regex(/^[\w.-]{1,128}$/),
    timeZone,
    scope: z.literal('this')
  }
  const title = z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u)
  const event = { ...write, title, start: date, end: date }
  const reminder = { ...write, title, due: date.optional() }
  return z
    .discriminatedUnion('action', [
      z.strictObject({ action: z.literal('listCalendars') }),
      z.strictObject({ action: z.literal('listReminderLists') }),
      z.strictObject({
        action: z.literal('listEvents'),
        calendarId: id,
        start: date,
        end: date,
        timeZone,
        limit
      }),
      z.strictObject({
        action: z.literal('listReminders'),
        calendarId: id,
        completed: z.boolean(),
        limit
      }),
      z.strictObject({ action: z.literal('createEvent'), ...event }),
      z.strictObject({ action: z.literal('updateEvent'), ...event, id, occurrenceStart: date }),
      z.strictObject({ action: z.literal('createReminder'), ...reminder }),
      z.strictObject({ action: z.literal('updateReminder'), ...reminder, id }),
      z.strictObject({ action: z.literal('completeReminder'), ...write, id }),
      ...appleReadOperations()
    ])
    .refine(
      (op) =>
        !('start' in op) ||
        (Date.parse(op.end) > Date.parse(op.start) &&
          Date.parse(op.end) - Date.parse(op.start) <= 31 * 86400000),
      'Use a positive interval of at most 31 days.'
    )
})
export type AppleOperationInput = z.infer<typeof AppleOperation>
export const BotAppleOperation = lazyZodSchema(() =>
  z.strictObject({ callerSessionId: z.string().min(1), operation: AppleOperation })
)
export function appleSourceOf(op: AppleOperationInput): AppleSource {
  switch (op.action) {
    case 'searchContacts':
      return 'apple-contacts'
    case 'listFolders':
    case 'listFolderEntries':
    case 'readFolderMetadata':
    case 'readFolderText':
      return 'selected-folders'
    case 'listReminderLists':
    case 'listReminders':
    case 'createReminder':
    case 'updateReminder':
    case 'completeReminder':
      return 'apple-reminders'
    case 'listCalendars':
    case 'listEvents':
    case 'createEvent':
    case 'updateEvent':
      return 'apple-calendar'
  }
}
export const AppleJobSchema = lazyZodSchema(() =>
  z
    .strictObject({
      botId: z.string().min(1),
      botName: z.string().min(1),
      source: z.enum(APPLE_SOURCES),
      operation: AppleOperation.optional(),
      /** The owner approved exactly this write in Needs you, so the Mac doesn't ask again. */
      ownerApproved: z.literal(true).optional()
    })
    .refine((job) => !job.operation || appleSourceOf(job.operation) === job.source)
)
export type AppleJob = z.infer<typeof AppleJobSchema>

// Do not forward extra EventKit properties or an unbounded desktop reply to a model.
const AppleList = lazyZodSchema(() =>
  z.strictObject({
    id: z.string().min(1),
    title: z.string(),
    account: z.string(),
    writable: z.boolean()
  })
)
const AppleItem = lazyZodSchema(() =>
  z.strictObject({
    id: z.string().min(1),
    calendarId: z.string().min(1),
    title: z.string(),
    modified: z.string(),
    recurring: z.boolean()
  })
)
const EventRow = lazyZodSchema(() =>
  AppleItem.extend({ start: z.string(), end: z.string(), allDay: z.boolean() })
)
const ReminderRow = lazyZodSchema(() =>
  AppleItem.extend({ completed: z.boolean(), due: z.string().optional() })
)

export function appleResult(op: AppleOperationInput, value: unknown) {
  if (op.action === 'listCalendars' || op.action === 'listReminderLists') {
    return z.array(AppleList).max(100).parse(value)
  }
  if (op.action === 'listEvents') {
    return z
      .array(EventRow)
      .max(op.limit)
      .refine((rows) => rows.every((row) => row.calendarId === op.calendarId))
      .parse(value)
  }
  if (op.action === 'listReminders') {
    return z
      .array(ReminderRow)
      .max(op.limit)
      .refine((rows) =>
        rows.every((row) => row.calendarId === op.calendarId && row.completed === op.completed)
      )
      .parse(value)
  }
  if (!('idempotencyKey' in op)) {
    return appleReadResult(op, value)
  }
  const row = appleSourceOf(op) === 'apple-calendar' ? EventRow : ReminderRow
  return z.union([row, z.strictObject({ alreadyApplied: z.literal(true) })]).parse(value)
}
