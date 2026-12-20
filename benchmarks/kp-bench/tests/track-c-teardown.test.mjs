import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  bootHeadlessDaemon,
  findProcessesUnder,
  readDaemonPidFiles,
  terminateDaemonChildren
} from '../exporters/trial-lifecycle.mjs'
import {
  TRACK_C_LIVE_WALL_BUDGET_MS,
  trackCAgentTimeoutMs
} from '../runner/track-c-live-driver.mjs'
import { parseTrackCArgs } from '../runner/track-c-live.mjs'

const roots = []
const strays = []

afterEach(() => {
  for (const pid of strays.splice(0)) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // Already gone.
    }
  }
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

function isAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function makeHome() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'kp-track-c-teardown-'))
  roots.push(root)
  const homeDir = path.join(root, 'home')
  mkdirSync(path.join(homeDir, 'daemon'), { recursive: true })
  return homeDir
}

// A stand-in knotportd: it forks a detached terminal daemon that ignores SIGTERM and records it in
// daemon-v70.pid, as the real one does, then reports ready.
const FAKE_KNOTPORTD = `
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const dir = path.join(process.env.KNOTPORT_HOME, 'daemon')
fs.mkdirSync(dir, { recursive: true })
const entry = path.join(dir, 'daemon-entry.js')
fs.writeFileSync(entry, "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)\\n")
const child = spawn(process.execPath, [entry, '--socket', path.join(dir, 'daemon-v70.sock')], {
  detached: true,
  stdio: 'ignore'
})
child.unref()
fs.writeFileSync(path.join(dir, 'daemon-v70.pid'), JSON.stringify({ pid: child.pid, startedAtMs: Date.now() }))
setTimeout(() => {
  process.stdout.write(JSON.stringify({ type: 'knotport_server_ready', schemaVersion: 1, endpoint: 'ws://127.0.0.1:1' }) + '\\n')
}, 200)
setInterval(() => {}, 1000)
`

describe('Track C daemon teardown', () => {
  it('reads JSON and bare daemon pid files', () => {
    const homeDir = makeHome()
    writeFileSync(path.join(homeDir, 'daemon', 'daemon-v70.pid'), '{"pid":4242,"startedAtMs":1}')
    writeFileSync(path.join(homeDir, 'daemon', 'daemon-v69.pid'), '4343\n')
    writeFileSync(path.join(homeDir, 'daemon', 'daemon-v70.token'), 'secret')
    expect(readDaemonPidFiles(homeDir).toSorted()).toEqual([4242, 4343])
    expect(readDaemonPidFiles(path.join(homeDir, 'missing'))).toEqual([])
  })

  it('leaves no daemon-entry child alive after bootHeadlessDaemon stop', async () => {
    const homeDir = makeHome()
    const entry = path.join(path.dirname(homeDir), 'fake-knotportd.cjs')
    writeFileSync(entry, FAKE_KNOTPORTD)
    const daemon = await bootHeadlessDaemon({ knotportdEntry: entry, homeDir })
    const [childPid] = readDaemonPidFiles(homeDir)
    strays.push(childPid)
    expect(isAlive(childPid)).toBe(true)
    expect(findProcessesUnder(path.join(homeDir, 'daemon'))).toContain(childPid)

    await daemon.stop()

    expect(isAlive(daemon.pid)).toBe(false)
    expect(isAlive(childPid)).toBe(false)
    expect(findProcessesUnder(homeDir)).toEqual([])
  }, 30_000)

  it('is a no-op when nothing survives', async () => {
    const homeDir = makeHome()
    expect(await terminateDaemonChildren(homeDir, { graceMs: 100 })).toEqual([])
  })

  it('defaults the live wall budget to ten minutes and bounds the agent by it', () => {
    expect(TRACK_C_LIVE_WALL_BUDGET_MS).toBe(600_000)
    expect(parseTrackCArgs(['--live']).wallBudgetMs).toBe(600_000)
    expect(trackCAgentTimeoutMs()).toBe(555_000)
    expect(trackCAgentTimeoutMs(40_000)).toBe(30_000)
  })
})
