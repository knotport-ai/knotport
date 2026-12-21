import * as z from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'

export const APPLE_FOLDER_LIMIT = 12
export const APPLE_TEXT_LIMIT = 64 * 1024
export const APPLE_CONTACT_LIMIT = 25

export const AppleFolderId = lazyZodSchema(() => z.uuid())
export const AppleFolderSummary = lazyZodSchema(() =>
  z.strictObject({
    id: AppleFolderId,
    name: z.string().min(1).max(512),
    available: z.boolean()
  })
)

const relativePath = (root: boolean) =>
  z
    .string()
    .min(root ? 0 : 1)
    .max(1023)
    .refine((path) => {
      if (root && !path) {
        return true
      }
      return (
        !/[\\\p{Cc}\p{Cf}]/u.test(path) &&
        path.split('/').length <= 32 &&
        path.split('/').every((part) => part && part !== '.' && part !== '..')
      )
    }, 'Use a path relative to a selected folder.')

export const appleReadOperations = () =>
  [
    z.strictObject({
      action: z.literal('searchContacts'),
      by: z.enum(['name', 'email', 'phone']),
      query: z
        .string()
        .trim()
        .min(1)
        .max(256)
        .regex(/^[^\p{Cc}\p{Cf}]+$/u)
        .regex(/[\p{L}\p{N}]/u),
      limit: z.int().min(1).max(APPLE_CONTACT_LIMIT).default(10)
    }),
    z.strictObject({ action: z.literal('listFolders') }),
    z.strictObject({
      action: z.literal('listFolderEntries'),
      folderId: AppleFolderId,
      path: relativePath(true).default(''),
      depth: z.int().min(1).max(4).default(1),
      limit: z.int().min(1).max(100).default(50)
    }),
    z.strictObject({
      action: z.literal('readFolderMetadata'),
      folderId: AppleFolderId,
      path: relativePath(true).default('')
    }),
    z.strictObject({
      action: z.literal('readFolderText'),
      folderId: AppleFolderId,
      path: relativePath(false)
    })
  ] as const

type ReadOperation = z.infer<ReturnType<typeof appleReadOperations>[number]>

const kind = lazyZodSchema(() => z.enum(['file', 'directory']))
const contact = lazyZodSchema(() =>
  z.strictObject({
    displayName: z.string().max(256),
    organization: z.string().max(256),
    jobTitle: z.string().max(256),
    emails: z.array(z.string().max(320)).max(5),
    phones: z.array(z.string().max(64)).max(5)
  })
)

export function appleReadResult(op: ReadOperation, value: unknown) {
  switch (op.action) {
    case 'searchContacts':
      return z.array(contact).max(op.limit).parse(value)
    case 'listFolders':
      return z
        .array(AppleFolderSummary.omit({ available: true }))
        .max(APPLE_FOLDER_LIMIT)
        .parse(value)
    case 'listFolderEntries':
      return z
        .strictObject({
          entries: z.array(z.strictObject({ path: relativePath(false), kind })).max(op.limit),
          truncated: z.boolean()
        })
        .parse(value)
    case 'readFolderMetadata':
      return z
        .strictObject({
          kind,
          bytes: z.int().min(0).optional(),
          modified: z.iso.datetime()
        })
        .parse(value)
    case 'readFolderText':
      return z
        .strictObject({ text: z.string().max(APPLE_TEXT_LIMIT), truncated: z.boolean() })
        .parse(value)
  }
}
