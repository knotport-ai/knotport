import { ensureActiveKnotportProfile } from '../profile-index-store'
import { createHash } from 'node:crypto'
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync
} from 'node:fs'
import { join } from 'node:path'
import { lockSync } from 'proper-lockfile'
import * as z from 'zod'
import {
  writeDurableSecureJsonFile,
  bestEffortFsyncDirectorySync
} from '../../../shared/secure-storage/secure-file'
import { normalizeProfileIndex } from '../profile-index-schema'
import { getKnotportProfileIndexPath } from '../profile-storage-paths'
import { decodeStoredKnotportCloudSession } from './profile-cloud-session-codec'

const identity = z.object({ userId: z.string().trim().min(1), cloudProfileId: z.string().min(1) })
const legacy = z.object({
  version: z.literal(1),
  accounts: z
    .array(
      identity.extend({
        email: z.string(),
        linkedAt: z.number(),
        lastActiveAt: z.number(),
        knotportId: z.string().optional(),
        avatar: z
          .discriminatedUnion('source', [
            z.object({
              source: z.literal('generated'),
              style: z.literal('glass').optional(),
              seed: z.string(),
              version: z.number().optional()
            }),
            z.object({
              source: z.literal('uploaded'),
              uploadedAsset: z.string(),
              version: z.number().optional()
            })
          ])
          .optional()
      })
    )
    .max(1000)
})
const journalSchema = z.object({
  version: z.literal(1),
  phase: z.enum(['moving', 'verified']),
  digest: z.string().length(64),
  slots: z.array(z.string().length(64).nullable())
})
function digest(text: string): string {
  return createHash('sha256').update(text).digest('hex')
}
function slotName(id: string): string {
  const safe = /^[A-Za-z0-9_-]{1,80}$/.test(id)
    ? id
    : `${id.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 48) || 'account'}-${digest(id).slice(0, 12)}`
  return `account-session-${safe}.json.enc`
}
function checked(condition: unknown): asserts condition {
  if (!condition) {
    throw new Error('Unverified legacy login state')
  }
}
function directory(path: string): void {
  const info = lstatSync(path)
  checked(info.isDirectory() && (!process.getuid || info.uid === process.getuid()))
}
function read(path: string): string | null {
  const info = lstatSync(path, { throwIfNoEntry: false })
  if (!info) {
    return null
  }
  checked(
    info.isFile() &&
      info.nlink === 1 &&
      (!process.getuid || info.uid === process.getuid()) &&
      info.size < 16 * 1024 * 1024
  )
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
  try {
    const opened = fstatSync(fd)
    checked(opened.ino === info.ino && opened.dev === info.dev && opened.nlink === 1)
    return readFileSync(fd, 'utf8')
  } finally {
    closeSync(fd)
  }
}
function verifySession(raw: string, expected: z.infer<typeof identity>) {
  const result = decodeStoredKnotportCloudSession(raw)
  checked(
    result.status === 'found' &&
      result.persistence === 'encrypted' &&
      result.session.identity?.userId === expected.userId &&
      result.session.identity.cloudProfileId === expected.cloudProfileId
  )
  return result.session
}

// Called only by the startup owner. The journal contains content checksums and slot positions,
// never credentials or account names. Only a subsequent verified open may dispose staged files.
export function retireLegacyLogins(
  root: string,
  profileId: string
): 'absent' | 'staged' | 'retired' | 'deferred' {
  try {
    checked(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(profileId))
    const profiles = join(root, 'profiles')
    const dir = join(profiles, profileId)
    const source = join(dir, 'saved-knotport-accounts.json')
    const stage = join(dir, '.retired-logins-v1')
    const journal = join(stage, 'journal.json')
    if (
      !lstatSync(source, { throwIfNoEntry: false }) &&
      !lstatSync(stage, { throwIfNoEntry: false })
    ) {
      return 'absent'
    }
    directory(root)
    directory(profiles)
    directory(dir)
    if (!lstatSync(stage, { throwIfNoEntry: false })) {
      mkdirSync(stage, { mode: 0o700 })
    }
    directory(stage)
    checked(process.platform === 'win32' || (lstatSync(stage).mode & 0o077) === 0)
    const release = lockSync(journal, { realpath: false, stale: 120000 })
    try {
      const backup = join(stage, 'index')
      const original = read(source)
      const moved = read(backup)
      const saved = read(journal)
      if (original === null && moved === null) {
        if (saved !== null) {
          checked(journalSchema.parse(JSON.parse(saved)).phase === 'verified')
          unlinkSync(journal)
        }
        return 'absent'
      }
      checked(original === null || moved === null)
      const raw = original ?? moved
      checked(raw)
      const rows = legacy.parse(JSON.parse(raw)).accounts
      const names = rows.map((row) => slotName(row.userId))
      checked(new Set(names.map((name) => name.toLowerCase())).size === names.length)
      const file = getKnotportProfileIndexPath(root)
      const content = read(file)
      checked(content)
      const parsed: unknown = JSON.parse(content)
      const header = z
        .object({
          schemaVersion: z.literal(1),
          activeProfileId: z.literal(profileId),
          profiles: z.array(z.object({ id: z.string() }))
        })
        .parse(parsed)
      const index = normalizeProfileIndex(parsed)
      checked(
        index &&
          index.profiles.length === header.profiles.length &&
          new Set(header.profiles.map((p) => p.id.toLowerCase())).size === index.profiles.length
      )
      const current = index.profiles.find((p) => p.id === profileId)
      checked(current && (current.kind === 'cloud-linked') === Boolean(current.cloud))
      const activePath = join(dir, 'account-session.json.enc')
      const canonical = read(activePath)
      const cloud = current.cloud
      const active = cloud && canonical ? verifySession(canonical, identity.parse(cloud)) : null
      checked(cloud ? active && active.expiresAt > Date.now() : canonical === null)
      const existing = saved === null ? null : journalSchema.parse(JSON.parse(saved))
      checked(
        !existing || (existing.digest === digest(raw) && existing.slots.length === names.length)
      )
      const files = names.map((name, i) => {
        const path = join(dir, name),
          target = join(stage, String(i))
        const before = read(path),
          after = read(target)
        checked(before === null || after === null)
        const bytes = before ?? after
        const sum = bytes === null ? null : digest(bytes)
        checked(
          !existing || existing.slots[i] === sum || (existing.phase === 'verified' && sum === null)
        )
        if (bytes !== null) {
          const slot = verifySession(bytes, rows[i]!)
          if (cloud?.userId === rows[i]!.userId && !existing) {
            checked(
              active &&
                slot.refreshToken === active.refreshToken &&
                slot.identity?.cloudProfileId === cloud.cloudProfileId
            )
          }
        }
        return { path, target, before, after, sum }
      })
      const match = rows.find(
        (row) => row.userId === cloud?.userId && row.cloudProfileId === cloud?.cloudProfileId
      )
      if (!existing && cloud && match && !cloud.self && (match.avatar || match.knotportId)) {
        cloud.self = { avatar: match.avatar, knotportId: match.knotportId }
        checked(read(file) === content && read(activePath) === canonical)
        checked(
          writeDurableSecureJsonFile(file, parsed, {
            shouldPublish: () => read(file) === content && read(activePath) === canonical
          })
        )
      }
      const committed = read(file)
      checked(
        committed &&
          (!cloud ||
            normalizeProfileIndex(JSON.parse(committed))?.profiles.find((p) => p.id === profileId)
              ?.cloud?.userId === cloud.userId)
      )
      const verify = () => checked(read(file) === committed && read(activePath) === canonical)
      const state = existing ?? {
        version: 1,
        phase: 'moving',
        digest: digest(raw),
        slots: files.map((f) => f.sum)
      }
      if (!existing) {
        checked(writeDurableSecureJsonFile(journal, state))
      }
      if (state.phase === 'moving') {
        for (const slot of files) {
          if (slot.before === null) {
            continue
          }
          verify()
          checked(read(slot.path) === slot.before && read(slot.target) === null)
          renameSync(slot.path, slot.target)
          checked(read(slot.target) === slot.before)
        }
        if (original !== null) {
          verify()
          checked(read(source) === raw && read(backup) === null)
          renameSync(source, backup)
        }
        checked(read(backup) === raw)
        bestEffortFsyncDirectorySync(dir)
        bestEffortFsyncDirectorySync(stage)
        checked(writeDurableSecureJsonFile(journal, { ...state, phase: 'verified' }))
        return 'staged'
      }
      checked(original === null && moved === raw)
      for (const slot of files) {
        verify()
        checked(read(slot.path) === null)
        if (slot.after !== null) {
          checked(read(slot.target) === slot.after)
          unlinkSync(slot.target)
        }
      }
      verify()
      checked(read(backup) === raw)
      unlinkSync(backup)
      unlinkSync(journal)
      bestEffortFsyncDirectorySync(stage)
      return 'retired'
    } finally {
      release()
    }
  } catch {
    return 'deferred'
  }
}

export function openOwnedProfile(root: string) {
  const profile = ensureActiveKnotportProfile(root)
  const result = retireLegacyLogins(root, profile.profile.id)
  if (result === 'deferred') {
    console.warn('[knotport-account] Legacy login cleanup deferred until the next launch.')
  }
  return result === 'staged' ? ensureActiveKnotportProfile(root) : profile
}
