import type { ChildProcess, ExecFileOptions } from 'node:child_process'

export type MacDockExecFile = (
  file: string,
  args: string[],
  optionsOrCallback: ExecFileOptions | ((error: Error | null) => void),
  callback?: (error: Error | null) => void
) => unknown

type MacDockIconChildProcess = Pick<ChildProcess, 'kill' | 'once'>

const MAC_DOCK_ICON_SCRIPT = [
  'use framework "AppKit"',
  'use scripting additions',
  'set appPath to system attribute "KNOTPORT_APP_BUNDLE_PATH"',
  'set iconPath to system attribute "KNOTPORT_APP_ICON_PATH"',
  "set image to current application's NSImage's alloc()'s initWithContentsOfFile:iconPath",
  'if image is missing value then error "Knotport app icon image could not be loaded"',
  "set ok to current application's NSWorkspace's sharedWorkspace()'s setIcon:image forFile:appPath options:0",
  'if ok is false then error "Knotport app icon could not be persisted"'
]

const MAC_DOCK_ICON_CLEAR_SCRIPT = [
  'use framework "AppKit"',
  'use scripting additions',
  'set appPath to system attribute "KNOTPORT_APP_BUNDLE_PATH"',
  "set ok to current application's NSWorkspace's sharedWorkspace()'s setIcon:(missing value) forFile:appPath options:0",
  'if ok is false then error "Knotport app icon could not be cleared"'
]

const MAC_DOCK_ICON_COMMAND_TIMEOUT_MS = 10_000
const MAC_DOCK_ICON_COMMAND_FALLBACK_MS = 1_000

let macDockIconPersistenceQueue = Promise.resolve()

type BoundedMacDockIconCommandOptions = {
  args: string[]
  execFile: MacDockExecFile
  file: string
  onError: (error: Error) => void
  options?: ExecFileOptions
  timeoutWarning: string
}

function toError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value))
}

function isMacDockIconChildProcess(value: unknown): value is MacDockIconChildProcess {
  return (
    typeof value === 'object' &&
    value !== null &&
    'kill' in value &&
    typeof value.kill === 'function' &&
    'once' in value &&
    typeof value.once === 'function'
  )
}

function runBoundedMacDockIconCommand({
  args,
  execFile,
  file,
  onError,
  options,
  timeoutWarning
}: BoundedMacDockIconCommandOptions): Promise<boolean> {
  return new Promise((resolve) => {
    let childProcess: MacDockIconChildProcess | undefined
    let settled = false
    let forceFallback: NodeJS.Timeout | undefined

    const finish = (error: Error | null): void => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(fallback)
      if (forceFallback) {
        clearTimeout(forceFallback)
      }
      if (error) {
        onError(error)
      }
      resolve(!error)
    }

    const finishAfterFallback = (): void => {
      if (settled) {
        return
      }
      settled = true
      if (forceFallback) {
        clearTimeout(forceFallback)
      }
      console.warn(timeoutWarning)
      resolve(false)
    }

    const fallback = setTimeout(() => {
      if (settled) {
        return
      }
      if (!childProcess) {
        finishAfterFallback()
        return
      }
      // Hold the queue until an older icon process can no longer overwrite the result.
      childProcess.once('exit', finishAfterFallback)
      childProcess.once('close', finishAfterFallback)
      forceFallback = setTimeout(finishAfterFallback, MAC_DOCK_ICON_COMMAND_FALLBACK_MS)
      childProcess.kill()
    }, MAC_DOCK_ICON_COMMAND_TIMEOUT_MS + MAC_DOCK_ICON_COMMAND_FALLBACK_MS)

    try {
      const maybeChildProcess = execFile(
        file,
        args,
        {
          ...options,
          timeout: MAC_DOCK_ICON_COMMAND_TIMEOUT_MS
        },
        finish
      )
      if (isMacDockIconChildProcess(maybeChildProcess)) {
        childProcess = maybeChildProcess
      }
    } catch (error) {
      finish(toError(error))
    }
  })
}

function handleMacDockIconQueueError(error: unknown): void {
  console.warn('[app-icon] failed to persist macOS dock icon:', error)
}

export function enqueueMacDockIconPersistence(work: () => Promise<void>): void {
  macDockIconPersistenceQueue = macDockIconPersistenceQueue
    .catch(handleMacDockIconQueueError)
    .then(work)
    .catch(handleMacDockIconQueueError)
}

export function runMacCustomIconCommand(
  execFile: MacDockExecFile,
  appBundlePath: string,
  iconPath: string
): Promise<boolean> {
  return runBoundedMacDockIconCommand({
    args: MAC_DOCK_ICON_SCRIPT.flatMap((line) => ['-e', line]),
    execFile,
    file: '/usr/bin/osascript',
    onError: (error) => {
      console.warn('[app-icon] failed to persist macOS dock icon:', error)
    },
    options: {
      env: {
        ...process.env,
        KNOTPORT_APP_BUNDLE_PATH: appBundlePath,
        KNOTPORT_APP_ICON_PATH: iconPath
      }
    },
    timeoutWarning: '[app-icon] timed out persisting macOS dock icon'
  })
}

export function clearMacCustomIconMetadata(
  execFile: MacDockExecFile,
  appBundlePath: string
): Promise<boolean> {
  const clearAppKitIcon = (): Promise<boolean> => {
    return runBoundedMacDockIconCommand({
      args: MAC_DOCK_ICON_CLEAR_SCRIPT.flatMap((line) => ['-e', line]),
      execFile,
      file: '/usr/bin/osascript',
      onError: (error) => {
        console.warn('[app-icon] failed to clear macOS dock icon:', error)
      },
      options: {
        env: {
          ...process.env,
          KNOTPORT_APP_BUNDLE_PATH: appBundlePath
        }
      },
      timeoutWarning: '[app-icon] timed out clearing macOS dock icon'
    })
  }

  const clearAttribute = (attribute: string): Promise<boolean> => {
    return runBoundedMacDockIconCommand({
      args: ['-d', attribute, appBundlePath],
      execFile,
      file: '/usr/bin/xattr',
      onError: (error) => {
        if (!error.message.includes('No such xattr')) {
          console.warn(`[app-icon] failed to clear macOS dock icon metadata ${attribute}:`, error)
        }
      },
      timeoutWarning: `[app-icon] timed out clearing macOS dock icon metadata ${attribute}`
    })
  }

  return clearAppKitIcon().then((cleared) =>
    Promise.all([
      clearAttribute('com.apple.FinderInfo'),
      clearAttribute('com.apple.ResourceFork')
    ]).then(() => cleared)
  )
}
