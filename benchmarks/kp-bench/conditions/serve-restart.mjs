// Restarts a headless `knotport serve` (or any launched server) mid-run and drops its gateway
// connections. It follows the e2e headless host's restart pattern
// (tests/layout-owner-e2e/helpers/headless-paired-runtime-host.ts): reserve a loopback port up
// front so the relaunched server reclaims the same endpoint, stop the process, run the downtime,
// relaunch, and wait until it accepts connections again. Clients connect through a gateway proxy
// so a `gateway-drop` can cut every live socket without touching the server.

import { spawn } from 'node:child_process'
import { createConnection, createServer } from 'node:net'

const CONDITION_KIND = 'serve-restart'
const READY_POLL_MS = 50
const STOP_GRACE_MS = 5000

export async function reserveLoopbackPort(host = '127.0.0.1') {
  const server = createServer()
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, host, resolve)
  })
  const { port } = server.address()
  await new Promise((resolve) => server.close(resolve))
  return port
}

function canConnect(host, port) {
  return new Promise((resolve) => {
    const socket = createConnection({ host, port })
    socket.once('connect', () => {
      socket.destroy()
      resolve(true)
    })
    socket.once('error', () => resolve(false))
  })
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** The default launcher: a loopback-only, pairing-free headless Knotport server. */
export function knotportServeLauncher({ knotportBin = 'knotport', env = process.env } = {}) {
  return ({ port, host }) =>
    spawn(
      knotportBin,
      ['serve', '--port', String(port), '--bind', host, '--no-pairing', '--json'],
      {
        env,
        stdio: 'ignore',
        detached: process.platform !== 'win32'
      }
    )
}

/** A TCP proxy in front of the server whose live sockets can be dropped on demand. */
export class GatewayProxy {
  constructor({ host, targetPort }) {
    this.host = host
    this.targetPort = targetPort
    this.port = null
    this.server = null
    this.sockets = new Set()
    this.drops = 0
  }

  async listen(port = 0) {
    this.server = createServer((client) => {
      const upstream = createConnection({ host: this.host, port: this.targetPort })
      for (const socket of [client, upstream]) {
        this.sockets.add(socket)
        socket.on('close', () => this.sockets.delete(socket))
        socket.on('error', () => {
          client.destroy()
          upstream.destroy()
        })
      }
      client.pipe(upstream)
      upstream.pipe(client)
    })
    await new Promise((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(port, this.host, resolve)
    })
    this.port = this.server.address().port
    return this.port
  }

  async close() {
    for (const socket of this.sockets) {
      socket.destroy()
    }
    this.sockets.clear()
    if (this.server) {
      await new Promise((resolve) => this.server.close(() => resolve()))
      this.server = null
    }
  }

  /** Destroy every live connection, refuse new ones for downtimeMs, then listen again. */
  async drop(downtimeMs) {
    const port = this.port
    const dropped = this.sockets.size
    await this.close()
    this.drops += 1
    await sleep(downtimeMs)
    await this.listen(port)
    return dropped
  }
}

/**
 * Serve-restart controller. Modes: `graceful` (SIGTERM, then SIGKILL after a grace period),
 * `crash` (SIGKILL) and `gateway-drop` (connections cut, server untouched). Every launched
 * process runs in its own process group and is reaped, so restarts leave no children behind.
 */
export class ServeRestartController {
  constructor(condition, { launch, host = '127.0.0.1', readyTimeoutMs = 30_000 } = {}) {
    if (condition?.kind !== CONDITION_KIND) {
      throw new Error(`ServeRestartController needs a ${CONDITION_KIND} condition`)
    }
    this.kind = CONDITION_KIND
    this.condition = condition
    this.launch = launch ?? knotportServeLauncher()
    this.host = host
    this.readyTimeoutMs = readyTimeoutMs
    this.port = null
    this.gateway = null
    this.current = null
    this.launched = []
  }

  get endpoint() {
    return { host: this.host, port: this.gateway?.port ?? null, servePort: this.port }
  }

  async start() {
    this.port = await reserveLoopbackPort(this.host)
    await this.spawnServer()
    this.gateway = new GatewayProxy({ host: this.host, targetPort: this.port })
    await this.gateway.listen()
    return this.endpoint
  }

  async spawnServer() {
    const child = this.launch({ port: this.port, host: this.host })
    const exited = new Promise((resolve) => {
      child.once('exit', (code, signal) => resolve({ code, signal }))
      child.once('error', (error) => resolve({ code: null, signal: null, error: error.message }))
    })
    const record = { child, pid: child.pid, exited, exit: null }
    void exited.then((exit) => {
      record.exit = exit
    })
    this.launched.push(record)
    this.current = record
    const startedAt = Date.now()
    while (Date.now() - startedAt < this.readyTimeoutMs) {
      if (record.exit) {
        throw new Error(`Server exited before it was ready: ${JSON.stringify(record.exit)}`)
      }
      if (await canConnect(this.host, this.port)) {
        return Date.now() - startedAt
      }
      await sleep(READY_POLL_MS)
    }
    throw new Error(
      `Server did not accept connections on ${this.host}:${this.port} in ${this.readyTimeoutMs}ms`
    )
  }

  signalGroup(record, signal) {
    try {
      process.kill(process.platform === 'win32' ? record.pid : -record.pid, signal)
    } catch (error) {
      if (error.code !== 'ESRCH' && !(record.exit && error.code === 'EPERM')) {
        throw error
      }
    }
  }

  async stopServer(record, graceful) {
    if (record.exit) {
      this.signalGroup(record, 'SIGKILL')
      return record.exit
    }
    this.signalGroup(record, graceful ? 'SIGTERM' : 'SIGKILL')
    const timeout = sleep(graceful ? STOP_GRACE_MS : STOP_GRACE_MS * 2).then(() => null)
    let exit = await Promise.race([record.exited, timeout])
    if (!exit) {
      this.signalGroup(record, 'SIGKILL')
      exit = await record.exited
    }
    // Reap anything the server left in its group.
    this.signalGroup(record, 'SIGKILL')
    return exit
  }

  async fire() {
    if (!this.current) {
      await this.start()
    }
    const mode = this.condition.mode ?? 'graceful'
    const downtimeMs = this.condition.downtimeMs ?? 0
    if (mode === 'gateway-drop') {
      const dropped = await this.gateway.drop(downtimeMs)
      return { mode, downtimeMs, droppedSockets: dropped, pid: this.current.pid }
    }
    const previous = this.current
    const exit = await this.stopServer(previous, mode === 'graceful')
    await sleep(downtimeMs)
    const readyMs = await this.spawnServer()
    return {
      mode,
      downtimeMs,
      previousPid: previous.pid,
      previousExit: exit,
      pid: this.current.pid,
      readyMs
    }
  }

  /** PIDs of every launched server that has not been reaped. */
  liveServerPids() {
    return this.launched.filter((record) => !record.exit).map((record) => record.pid)
  }

  async dispose() {
    await this.gateway?.close()
    for (const record of this.launched) {
      await this.stopServer(record, false)
    }
    this.current = null
  }
}
