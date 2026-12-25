import { afterEach, describe, expect, it } from 'vitest'
import type { IPty } from 'node-pty'
import { inspectLocalPtyForegroundNow } from './local-pty-foreground-inspection'
import { ptyProcesses, ptyShellPath } from './local-pty-provider-state'

type FakePty = IPty & { fd: number; processNameIsSpawnFile?: true }

/** Node-pty reports the leader of the terminal's foreground process group as `process`. */
function fakePty(
  foreground: () => string,
  extra: { fd?: number; processNameIsSpawnFile?: true } = {}
): FakePty {
  const noop = (): void => {}
  const event = (): { dispose: () => void } => ({ dispose: noop })
  return {
    pid: 100,
    fd: 7,
    cols: 80,
    rows: 24,
    handleFlowControl: false,
    get process(): string {
      return foreground()
    },
    onData: event,
    onExit: event,
    resize: noop,
    clear: noop,
    write: noop,
    kill: noop,
    pause: noop,
    resume: noop,
    ...extra
  }
}

const ids = new Set<string>()

function terminal(id: string, proc: FakePty, shellPath: string | null = '/bin/zsh'): void {
  ids.add(id)
  ptyProcesses.set(id, proc)
  if (shellPath) {
    ptyShellPath.set(id, shellPath)
  }
}

const platform = Object.getOwnPropertyDescriptor(process, 'platform')

afterEach(() => {
  for (const id of ids) {
    ptyProcesses.delete(id)
    ptyShellPath.delete(id)
  }
  ids.clear()
  if (platform) {
    Object.defineProperty(process, 'platform', platform)
  }
})

describe.skipIf(process.platform === 'win32')('inspectLocalPtyForegroundNow', () => {
  it('finds a shell idle at its prompt', () => {
    terminal(
      'idle',
      fakePty(() => 'zsh')
    )
    expect(inspectLocalPtyForegroundNow('idle')).toBe('no-children')
  })

  it('finds a command the shell runs in the foreground', () => {
    terminal(
      'build',
      fakePty(() => 'node')
    )
    expect(inspectLocalPtyForegroundNow('build')).toBe('children')
  })

  it('treats a terminal it cannot read as busy', () => {
    terminal(
      'unknown-shell',
      fakePty(() => 'zsh'),
      null
    )
    terminal(
      'retired',
      fakePty(() => 'zsh', { fd: -1 })
    )
    terminal(
      'spawn-file',
      fakePty(() => 'zsh', { processNameIsSpawnFile: true })
    )
    terminal(
      'unreadable',
      fakePty(() => {
        throw new Error('EBADF')
      })
    )
    expect(inspectLocalPtyForegroundNow('unknown-shell')).toBe('children')
    expect(inspectLocalPtyForegroundNow('retired')).toBe('unverifiable')
    expect(inspectLocalPtyForegroundNow('spawn-file')).toBe('unverifiable')
    expect(inspectLocalPtyForegroundNow('unreadable')).toBe('unverifiable')
  })

  it('never proves a Windows terminal idle, whose process name is its root', () => {
    terminal(
      'conpty',
      fakePty(() => 'zsh')
    )
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
    expect(inspectLocalPtyForegroundNow('conpty')).toBe('unverifiable')
  })

  it('has nothing to inspect once the terminal is gone', () => {
    expect(inspectLocalPtyForegroundNow('closed')).toBe('no-children')
  })
})
