import { runProcess } from '@knotport/process-host'
import { lstat } from 'node:fs/promises'
import type { Socket } from 'node:net'
import { dirname, isAbsolute, join } from 'node:path'
import { z } from 'zod'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import type { MacDesktopPeerChannel } from './mac-desktop-attachment-client'

export const MacDesktopReleaseIdentity = lazyZodSchema(() =>
  z.strictObject({
    identifier: z.string().regex(/^[A-Za-z0-9.-]{1,200}$/),
    teamId: z.string().regex(/^[A-Z0-9]{10}$/),
    cdHash: z.string().regex(/^[a-f0-9]{40}$/)
  })
)

export type MacDesktopReleaseIdentity = z.infer<typeof MacDesktopReleaseIdentity>
const SocketHandle = lazyZodSchema(() => z.object({ fd: z.int().min(3) }))

export const macDesktopReleaseRequirement = (release: MacDesktopReleaseIdentity): string =>
  JSON.stringify(MacDesktopReleaseIdentity.parse(release))

export async function macDesktopRootProtectedFile(path: string): Promise<boolean> {
  if (!isAbsolute(path)) {
    return false
  }
  for (let part = path; part !== '/'; part = dirname(part)) {
    const stat = await lstat(part)
    if (
      stat.uid !== 0 ||
      (stat.mode & 0o022) !== 0 ||
      (part === path ? !stat.isFile() || stat.nlink !== 1 : !stat.isDirectory())
    ) {
      return false
    }
    const acl = await runProcess({
      program: '/bin/ls',
      args: ['-lde', part],
      env: {},
      timeoutMs: 500,
      maxOutputBytes: 8192,
      killOnOutputLimit: true
    })
    if (acl.timedOut || acl.code !== 0 || !acl.stdout || acl.stdout.trimEnd().includes('\n')) {
      return false
    }
  }
  return true
}

export async function verifyProtectedMacRelease(
  path: string,
  identity: MacDesktopReleaseIdentity,
  bundle?: string
): Promise<boolean> {
  // Refuse executables that the local caller could replace between validation and spawn.
  if (!(await macDesktopRootProtectedFile(path))) {
    return false
  }
  const { identifier, teamId, cdHash } = MacDesktopReleaseIdentity.parse(identity)
  const requirement = `anchor apple generic and identifier "${identifier}" and cdhash H"${cdHash}" and certificate leaf[subject.OU] = "${teamId}" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists`
  const result = await runProcess({
    program: '/usr/bin/codesign',
    args: [
      '--verify',
      '--strict',
      ...(bundle ? ['--deep'] : []),
      '-R',
      `=${requirement}`,
      bundle ?? path
    ],
    env: {},
    stdio: 'ignore',
    timeoutMs: bundle ? 5_000 : 500
  })
  return !result.timedOut && result.code === 0
}

export async function macDesktopConnectedPeer(
  socket: Socket,
  enrollment: MacDesktopReleaseIdentity,
  verifierIdentity: MacDesktopReleaseIdentity
): Promise<MacDesktopPeerChannel> {
  const release = MacDesktopReleaseIdentity.parse(enrollment)
  const requiredCode = macDesktopReleaseRequirement(release)
  const helper = join(dirname(process.execPath), 'knotport-socket-owner')
  const listeners = new Set<() => void>()
  const binding = {}
  const stop = new AbortController()
  const handle = '_handle' in socket ? socket._handle : undefined
  const descriptor = SocketHandle.safeParse(handle)
  let auditToken: string | undefined
  let checking: Promise<void> | undefined

  function close(): void {
    if (stop.signal.aborted) {
      return
    }
    stop.abort()
    socket.destroy()
    for (const listener of listeners) {
      listener()
    }
    listeners.clear()
  }

  function sameSocket(): boolean {
    return (
      !stop.signal.aborted &&
      !socket.destroyed &&
      !socket.connecting &&
      '_handle' in socket &&
      socket._handle === handle
    )
  }

  socket.once('close', close)
  socket.once('error', close)
  if (process.platform !== 'darwin' || !descriptor.success || !sameSocket()) {
    close()
    throw new Error('The original macOS socket is unavailable.')
  }
  const { fd } = descriptor.data

  async function check(): Promise<void> {
    try {
      if (!sameSocket()) {
        throw new Error('The original macOS socket changed.')
      }
      const result = await runProcess({
        program: helper,
        args: ['--verify-window-peer', release.identifier, release.teamId, release.cdHash],
        stdio: ['ignore', 'pipe', 'ignore', fd],
        // The launch must inherit this process's connected socket descriptor.
        launch: () => null,
        env: {},
        signal: stop.signal,
        timeoutMs: 500,
        maxOutputBytes: 1024,
        killOnOutputLimit: true
      })
      const token = result.stdout.trim()
      if (
        !sameSocket() ||
        result.timedOut ||
        result.code !== 0 ||
        !/^[A-Za-z0-9+/]{43}=$/.test(token) ||
        (auditToken !== undefined && auditToken !== token)
      ) {
        throw new Error('The macOS socket peer could not be authenticated.')
      }
      auditToken = token
    } catch (error) {
      close()
      throw error
    }
  }

  try {
    if (!(await verifyProtectedMacRelease(helper, verifierIdentity))) {
      throw new Error('The macOS socket verifier is not enrolled.')
    }
    await check()
  } catch (error) {
    close()
    throw error
  }

  return {
    verifyPeer({ uid, codeRequirement }) {
      return sameSocket() &&
        auditToken &&
        uid === process.getuid?.() &&
        uid === process.geteuid?.() &&
        codeRequirement === requiredCode
        ? binding
        : null
    },
    revalidatePeer() {
      checking ??= check().finally(() => {
        checking = undefined
      })
      return checking
    },
    close,
    onClose(listener) {
      if (stop.signal.aborted) {
        listener()
      } else {
        listeners.add(listener)
      }
      return () => listeners.delete(listener)
    }
  }
}
