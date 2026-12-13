import { createSocket, type Socket } from 'node:dgram'
import { isIPv4 } from 'node:net'
import os from 'node:os'
import { isVirtualBridgeInterface } from '../../../shared/remote-runtime/pairing/pairing-address-auto-selection'
import { nearbyAdvertisement, nearbyQuery, readNearbyDns } from './nearby-mdns-codec'

export type LanInterface = { address: string; netmask: string; mac: string }
export type NearbyObservation = {
  localAddress: string
  address: string
  instance: string
  port: number
  ttl: number
}

const GROUP = '224.0.0.251'
const PORT = 5353
const MAX_QUERY_DELAY_MS = 10_000
const REPLY_INTERVAL_MS = 250

function isPrivate(address: string): boolean {
  if (!isIPv4(address)) {
    return false
  }
  const [a = 0, b = 0] = address.split('.').map(Number)
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
}

export function nearbyInterfaces(): LanInterface[] {
  try {
    return Object.entries(os.networkInterfaces())
      .filter(([name]) => !isVirtualBridgeInterface(name))
      .flatMap(([, addresses]) => addresses ?? [])
      .filter(
        (info) => !info.internal && info.mac !== '00:00:00:00:00:00' && isPrivate(info.address)
      )
      .map(({ address, netmask, mac }) => ({ address, netmask, mac }))
      .sort((left, right) => left.address.localeCompare(right.address))
  } catch {
    return []
  }
}

function ipv4Bits(address: string): number {
  return address.split('.').reduce((value, octet) => (value << 8) | Number(octet), 0)
}

export function isNearbySource(source: string, lan: LanInterface, loopback = false): boolean {
  if (loopback && source === '127.0.0.1' && lan.address === '127.0.0.1') {
    return true
  }
  if (!isPrivate(source) || !isPrivate(lan.address) || !isIPv4(lan.netmask)) {
    return false
  }
  const mask = ipv4Bits(lan.netmask)
  const ip = ipv4Bits(source)
  return (
    mask !== 0 &&
    (ip & mask) === (ipv4Bits(lan.address) & mask) &&
    (ip & ~mask) !== 0 &&
    (ip | mask) !== -1
  )
}

export function nearbyPermissionDenied(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return false
  }
  return (
    error.code === 'EACCES' ||
    error.code === 'EPERM' ||
    (process.platform === 'darwin' && error.code === 'EHOSTUNREACH')
  )
}

function bindSocket(socket: Socket): Promise<void> {
  return new Promise((resolve, reject) => {
    socket.once('error', reject)
    socket.bind(PORT, () => {
      socket.off('error', reject)
      resolve()
    })
  })
}

export async function startNearbyDiscovery(options: {
  lan: LanInterface
  instance: string
  port: number
  signal: AbortSignal
  onObservation: (observation: NearbyObservation) => void
  onError: (error: unknown) => void
  loopback?: boolean
}): Promise<() => void> {
  const { lan, instance, port, signal, onObservation, onError } = options
  const socket = createSocket({ type: 'udp4', reuseAddr: true })
  const announcement = nearbyAdvertisement(instance, lan.address, port)
  let timer: NodeJS.Timeout | undefined
  let closed = false
  let bound = false
  let configured = false
  let lastReply = 0

  const send = (packet: Buffer) => {
    socket.send(packet, PORT, GROUP, (error) => {
      if (error && !closed) {
        onError(error)
      }
    })
  }

  const refresh = (delay: number) => {
    timer = setTimeout(() => {
      if (!closed) {
        send(nearbyQuery)
        refresh(Math.min(delay * 2, MAX_QUERY_DELAY_MS))
      }
    }, delay).unref()
  }

  const stop = () => {
    if (closed) {
      return
    }
    closed = true
    clearTimeout(timer)
    signal.removeEventListener('abort', stop)
    if (configured) {
      socket.send(nearbyAdvertisement(instance, lan.address, port, true), PORT, GROUP, () => {
        socket.close()
      })
    } else if (bound) {
      socket.close()
    }
  }

  try {
    signal.throwIfAborted()
    await bindSocket(socket)
    bound = true
    signal.throwIfAborted()
    socket.on('error', (error) => {
      if (!closed) {
        onError(error)
      }
    })
    socket.addMembership(GROUP, lan.address)
    socket.setMulticastInterface(lan.address)
    socket.setMulticastTTL(255)
    socket.setMulticastLoopback(true)
    configured = true
    signal.addEventListener('abort', stop, { once: true })
    socket.on('message', (packet, info) => {
      if (closed || !isNearbySource(info.address, lan, options.loopback)) {
        return
      }
      const parsed = readNearbyDns(packet, info.address)
      const now = Date.now()
      if (parsed.query && now - lastReply >= REPLY_INTERVAL_MS) {
        lastReply = now
        send(announcement)
      }
      for (const sighting of parsed.sightings) {
        if (sighting.instance !== instance) {
          onObservation({ ...sighting, address: info.address, localAddress: lan.address })
        }
      }
    })
    send(announcement)
    send(nearbyQuery)
    refresh(500)
    return stop
  } catch (error) {
    stop()
    throw error
  }
}
