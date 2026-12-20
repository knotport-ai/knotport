import { constants, watch } from 'node:fs'
import { open } from 'node:fs/promises'
import { userInfo } from 'node:os'
import { isAbsolute, join, normalize } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { attachmentUnavailable } from '../core-desktop/mac-desktop-attachment-client'
import {
  MacDesktopReleaseIdentity,
  macDesktopRootProtectedFile
} from '../core-desktop/mac-desktop-connected-peer'
import { resolveDaemonUnixSocketPath } from '../daemon/endpoint/publication/daemon-socket-endpoint-path'
import { macLocalRuntimeOwnerDirectory } from './profile-startup/desktop-profile-instance-lock'

const MAX_ENROLLMENT_BYTES = 16_384
const absolutePath = lazyZodSchema(() =>
  z
    .string()
    .max(4096)
    .refine(
      (path) =>
        isAbsolute(path) &&
        normalize(path) === path &&
        Array.from(path).every((ch) => ch.charCodeAt(0) >= 32)
    )
)
export const MacDesktopWindowSlot = lazyZodSchema(() => z.string().regex(/^[a-z0-9-]{1,24}$/))
const PinnedRelease = lazyZodSchema(() =>
  z.strictObject({
    executable: absolutePath,
    release: MacDesktopReleaseIdentity,
    verifier: MacDesktopReleaseIdentity
  })
)
const AccountWindow = lazyZodSchema(() =>
  PinnedRelease.extend({
    slot: MacDesktopWindowSlot,
    secondarySignIn: z.literal(true).optional(),
    profileId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
    accountId: z.string().min(1).max(128),
    cloudProfileId: z.string().min(1).max(128)
  })
)
const BrowserApprovedWindow = lazyZodSchema(() =>
  PinnedRelease.extend({
    slot: MacDesktopWindowSlot,
    secondarySignIn: z.literal(true),
    browserApproved: z.literal(true),
    primaryJoin: z.literal(true).optional()
  })
)

const Enrollment = lazyZodSchema(() =>
  z.strictObject({
    version: z.literal(1),
    uid: z.int().positive(),
    original: PinnedRelease.extend({
      userDataPath: absolutePath,
      hostKeyId: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
      sourceId: z.string().min(1).max(128)
    }),
    windows: z
      .array(z.union([AccountWindow, BrowserApprovedWindow]))
      .min(1)
      .max(8)
      .refine((windows) => new Set(windows.map(({ slot }) => slot)).size === windows.length)
      .refine((windows) => {
        const secondary = windows.filter(({ secondarySignIn }) => secondarySignIn)
        const profileIds = windows.flatMap((window) =>
          'profileId' in window ? [window.profileId] : []
        )
        return secondary.every(
          (target) =>
            (!('profileId' in target) ||
              profileIds.filter((id) => id === target.profileId).length === 1) &&
            windows.filter(
              (window) =>
                window.executable === target.executable &&
                ('primaryJoin' in window && window.primaryJoin === true) ===
                  ('primaryJoin' in target && target.primaryJoin === true)
            ).length === 1
        )
      })
  })
)

// Legacy enrollments may contain additional slots. Never serve or select those slots.
export function isPrimaryWindow(window: z.infer<typeof Enrollment>['windows'][number]): boolean {
  return 'browserApproved' in window && window.primaryJoin === true
}

export function parseMacDesktopInstallationPolicy(value: unknown) {
  return Enrollment.parse(value)
}

export type MacDesktopInstallationEnrollment = Readonly<{
  policy: z.infer<typeof Enrollment>
  stillEnrolled: () => boolean
  verify: () => Promise<boolean>
  onWithdraw: (listener: () => void) => () => void
  close: () => void
  endpoint: (slot: string) => string
}>

async function readPolicy(path: string): Promise<Buffer> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await file.stat()
    if (
      !stat.isFile() ||
      stat.uid !== 0 ||
      (stat.mode & 0o022) !== 0 ||
      stat.nlink !== 1 ||
      stat.size > MAX_ENROLLMENT_BYTES
    ) {
      throw attachmentUnavailable()
    }
    const bytes = Buffer.alloc(MAX_ENROLLMENT_BYTES + 1)
    const { bytesRead: count } = await file.read(bytes)
    if (count !== stat.size) {
      throw attachmentUnavailable()
    }
    return bytes.subarray(0, count)
  } finally {
    await file.close()
  }
}

export async function readMacDesktopInstallationEnrollment(): Promise<MacDesktopInstallationEnrollment> {
  const uid = process.getuid?.()
  if (process.platform !== 'darwin' || !uid || uid !== process.geteuid?.()) {
    throw attachmentUnavailable()
  }
  const path = join('/Library', 'Application Support', 'Knotport', 'Local Runtime', `${uid}.json`)
  try {
    if (!(await macDesktopRootProtectedFile(path))) {
      throw attachmentUnavailable()
    }
    const enrolled = await readPolicy(path)
    const policy = parseMacDesktopInstallationPolicy(JSON.parse(enrolled.toString('utf8')))
    if (policy.uid !== uid) {
      throw attachmentUnavailable()
    }
    const ownerRoot = macLocalRuntimeOwnerDirectory(
      join(userInfo().homedir, 'Library', 'Application Support')
    )
    const listeners = new Set<() => void>()
    let withdrawn = false
    const watcher = watch(path, { persistent: false }, close)
    watcher.on('error', close)
    function close(): void {
      if (!withdrawn) {
        withdrawn = true
        watcher.close()
        for (const listener of listeners) {
          listener()
        }
        listeners.clear()
      }
    }
    const verify = async (): Promise<boolean> => {
      if (!withdrawn) {
        try {
          if ((await readPolicy(path)).equals(enrolled) && !withdrawn) {
            return true
          }
        } catch {
          // An unreadable or changed policy withdraws the previously pinned enrollment.
        }
        close()
      }
      return false
    }
    if (!(await verify())) {
      throw attachmentUnavailable()
    }
    return {
      policy,
      stillEnrolled: () => !withdrawn,
      verify,
      close,
      onWithdraw(listener) {
        if (withdrawn) {
          listener()
        } else {
          listeners.add(listener)
        }
        return () => listeners.delete(listener)
      },
      endpoint: (slot) =>
        resolveDaemonUnixSocketPath(
          ownerRoot,
          `w-${MacDesktopWindowSlot.parse(slot)}.sock`,
          'darwin',
          uid
        )
    }
  } catch {
    throw attachmentUnavailable()
  }
}
