import { app } from 'electron'
import { requireDesktopOwnerPreReady } from './desktop-process-readiness'
import { enableLinearRegexpFallback } from './chromium-policy/linear-regexp-fallback'
import { waitForPromiseWithSignal } from '../../shared/concurrency/abort-signal-reason'

const FIXED_ENTRY_PREFLIGHT_TIMEOUT_MS = 10_000
import type { AttachedDesktopOwner } from '../core-desktop/desktop-owner-window'
import type {
  MacDesktopClientChannel,
  MacDesktopOwnerEnrollment
} from '../core-desktop/mac-desktop-attachment'
import { readPackagedPreviewMetadata } from './profile-startup/packaged-preview-identity'

export type DesktopProcessLaunch =
  | { kind: 'owner' }
  | { kind: 'attached'; connection: AttachedDesktopOwner | null }

let attachedOwner: AttachedDesktopOwner | null | undefined
let launchTaken = false
export const OPEN_ENROLLED_WINDOW_ARG = '--knotport-open-enrolled-window'
export const RUN_ENROLLED_OWNER_ARG = '--knotport-run-enrolled-owner'

/** The native launcher must await staging before loading the desktop entry. */
export async function stageDesktopProcessAttachment(
  enrollment: MacDesktopOwnerEnrollment | null,
  connect: () => Promise<MacDesktopClientChannel>,
  attach = false,
  confirmSignIn?: () => Promise<boolean>,
  detachSignIn?: () => Promise<void>,
  primaryJoin = false,
  recovery?: {
    reconnect: (signal: AbortSignal) => Promise<MacDesktopClientChannel>
    stillEnrolled: () => boolean
  }
): Promise<void> {
  if (launchTaken || attachedOwner !== undefined) {
    throw new Error('The desktop launch has already been selected.')
  }
  attachedOwner = null
  const { connectMacDesktopAttachment } =
    await import('../core-desktop/mac-desktop-attachment-client')
  const connection = recovery
    ? await import('../core-desktop/mac-desktop-attachment-recovery').then(
        ({ connectResumableMacDesktopAttachment }) =>
          connectResumableMacDesktopAttachment({
            ...recovery,
            enrollment,
            connect,
            attach,
            confirmSignIn,
            primaryJoin
          })
      )
    : await connectMacDesktopAttachment(enrollment, connect, attach, confirmSignIn, primaryJoin)
  if (launchTaken) {
    connection.close?.()
    throw new Error('The desktop launch has already started.')
  }
  attachedOwner = {
    ...connection,
    detachSignIn:
      detachSignIn &&
      (async () => {
        connection.close?.()
        await detachSignIn()
      })
  }
}

export function takeDesktopProcessLaunch(
  argv: readonly string[] = process.argv
): DesktopProcessLaunch {
  if (launchTaken) {
    throw new Error('The desktop launch has already started.')
  }
  launchTaken = true
  const connection = attachedOwner
  attachedOwner = undefined
  return connection === undefined && !argv.includes(OPEN_ENROLLED_WINDOW_ARG)
    ? { kind: 'owner' }
    : { kind: 'attached', connection: connection ?? null }
}

export function beginDesktopProcessLaunch(
  launch: DesktopProcessLaunch,
  ports: {
    preflightOwner(): boolean | Promise<boolean>
    startAttached(connection: AttachedDesktopOwner): void
  }
): boolean | Promise<boolean> {
  if (launch.kind === 'owner') {
    requireDesktopOwnerPreReady()
    enableLinearRegexpFallback()
    return ports.preflightOwner()
  }
  if (!launch.connection) {
    throw new Error('An authenticated original desktop connection is required.')
  }
  launch.connection.requireCurrent()
  ports.startAttached(launch.connection)
  return false
}

export async function startDesktopAfterEnrollmentCheck(
  start: () => void | Promise<void>,
  refuse: (error?: unknown) => void,
  argv: readonly string[] = process.argv
): Promise<void> {
  const packaged =
    process.platform === 'darwin' &&
    app?.isPackaged &&
    readPackagedPreviewMetadata(app.getAppPath())
  const owner = argv.includes(RUN_ENROLLED_OWNER_ARG)
  const window = argv.includes(OPEN_ENROLLED_WINDOW_ARG)
  const fixed =
    packaged &&
    (packaged.macFixedEntry || packaged.macSecondaryWindow || packaged.macFixedAcceptance)
  const ordinaryServe =
    packaged &&
    !packaged.macSecondaryWindow &&
    !packaged.macFixedAcceptance &&
    argv.slice(1).some((argument) => argument === '--serve' || argument.startsWith('--serve-'))
  const continueStartup = () => {
    void Promise.resolve(start()).catch(refuse)
  }
  try {
    if (!owner && !window && (!fixed || ordinaryServe)) {
      continueStartup()
      return
    }
    const deadline = AbortSignal.timeout(FIXED_ENTRY_PREFLIGHT_TIMEOUT_MS)
    const preflight = import('./mac-desktop-fixed-entry').then(
      ({ prepareMacDesktopFixedEntry }) => {
        deadline.throwIfAborted()
        return prepareMacDesktopFixedEntry(argv.slice(1), deadline)
      }
    )
    const connectPresentation = await waitForPromiseWithSignal(preflight, deadline)
    if (connectPresentation) {
      // Sign-in and owner RPC can require Electron readiness, so the ESM entry must finish first.
      void app.whenReady().then(connectPresentation).then(continueStartup).catch(refuse)
    } else {
      continueStartup()
    }
  } catch (error) {
    refuse(error)
  }
}
