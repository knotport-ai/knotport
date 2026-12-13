import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { launchDaemonChild, terminateLaunchedDaemonChild } from './daemon-launched-child'
import { getDaemonPidPath, getDaemonSocketPath, getDaemonTokenPath } from './daemon-spawner'

it('lets pending daemon readiness settle after a launcher stall exceeds the startup timeout', async () => {
  const userDataPath = await mkdtemp(join(tmpdir(), 'knotport-daemon-ready-'))
  const entryPath = join(userDataPath, 'child.cjs')
  const readyFile = join(userDataPath, 'send-ready')
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
  try {
    await writeFile(
      entryPath,
      `const { existsSync } = require('node:fs')
const ready = setInterval(() => {
  if (existsSync(${JSON.stringify(readyFile)})) {
    clearInterval(ready)
    process.send({ type: 'ready', pid: process.pid, startedAtMs: 1 })
  }
}, 10)
process.once('disconnect', () => process.exit(0))
`
    )
    const launching = launchDaemonChild({
      entryPath,
      forkEntryPath: entryPath,
      userDataPath,
      socketPath: getDaemonSocketPath(userDataPath),
      tokenPath: getDaemonTokenPath(userDataPath),
      pidPath: getDaemonPidPath(userDataPath),
      launchNonce: 'delayed-readiness',
      macosLoginSessionWatch: false,
      startupTimeoutMs: 10
    })
    // The deadline callback runs first after a stall, ahead of the readiness IPC.
    clock.mockReturnValue(1_000)
    vi.advanceTimersByTime(10)
    const [launched] = await Promise.all([launching, writeFile(readyFile, '')])
    try {
      expect(launched.identity).toEqual({
        pid: launched.child.pid,
        startedAtMs: 1,
        launchNonce: 'delayed-readiness'
      })
    } finally {
      await terminateLaunchedDaemonChild(launched.child)
    }
  } finally {
    clock.mockRestore()
    vi.useRealTimers()
    await rm(userDataPath, { recursive: true, force: true })
  }
})
