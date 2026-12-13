// Adapted from Kordi Bridges bridges/cli/src/mdns.rs, copyright 2026 shuyhere, MIT.
// See resources/licenses/kordi/LICENSE.
import { Buffer } from 'node:buffer'

const SERVICE = '_knotport-nearby._tcp.local'
const PTR = 12
const TXT = 16
const SRV = 33
const A = 1
const TTL = 20
const ALLOWED_INSTANCE = /^[a-f0-9]{32}$/
const MAX_PACKET = 1400

function encodeName(name: string): Buffer {
  return Buffer.concat([
    ...name
      .split('.')
      .map((label) => Buffer.concat([Buffer.from([label.length]), Buffer.from(label)])),
    Buffer.from([0])
  ])
}

function header(flags: number, queries: number, answers: number): Buffer {
  const bytes = Buffer.alloc(12)
  bytes.writeUInt16BE(flags, 2)
  bytes.writeUInt16BE(queries, 4)
  bytes.writeUInt16BE(answers, 6)
  return bytes
}

export const nearbyQuery = Buffer.concat([
  header(0, 1, 0),
  encodeName(SERVICE),
  Buffer.from([0, PTR, 0, 1])
])

function record(name: string, type: number, data: Buffer, ttl: number): Buffer {
  const fields = Buffer.alloc(10)
  fields.writeUInt16BE(type)
  fields.writeUInt16BE(type === PTR ? 1 : 0x8001, 2)
  fields.writeUInt32BE(ttl, 4)
  fields.writeUInt16BE(data.length, 8)
  return Buffer.concat([encodeName(name), fields, data])
}

export function nearbyAdvertisement(
  instance: string,
  address: string,
  port: number,
  leaving = false
): Buffer {
  const name = `${instance}.${SERVICE}`
  const target = `${instance}.local`
  const serviceData = Buffer.alloc(6)
  serviceData.writeUInt16BE(port, 4)
  const ttl = leaving ? 0 : TTL
  return Buffer.concat([
    header(0x8400, 0, 4),
    record(SERVICE, PTR, encodeName(name), ttl),
    record(name, SRV, Buffer.concat([serviceData, encodeName(target)]), ttl),
    record(name, TXT, Buffer.from([0]), ttl),
    record(target, A, Buffer.from(address.split('.').map(Number)), ttl)
  ])
}

function readName(bytes: Buffer, start: number): { name: string; end: number } {
  const labels: string[] = []
  let offset = start
  let end: number | undefined
  let total = 0
  for (let count = 0; count < 128 && offset < bytes.length; count++) {
    const length = bytes.readUInt8(offset++)
    if (!length) {
      return { name: labels.join('.').toLowerCase(), end: end ?? offset }
    }
    if ((length & 0xc0) === 0xc0) {
      const destination = ((length & 0x3f) << 8) | bytes.readUInt8(offset)
      if (destination >= offset - 1 || destination < 12) {
        break
      }
      end ??= offset + 1
      offset = destination
      continue
    }
    total += length + 1
    if (length > 63 || total > 255 || offset + length > bytes.length) {
      break
    }
    const label = bytes.toString('latin1', offset, offset + length)
    if (!/^[\w-]+$/.test(label)) {
      break
    }
    labels.push(label)
    offset += length
  }
  throw new Error('Invalid DNS name')
}

type Sighting = { instance: string; port: number; ttl: number }

export function readNearbyDns(
  bytes: Buffer,
  address: string
): { query: boolean; sightings: Sighting[] } {
  const empty: { query: boolean; sightings: Sighting[] } = { query: false, sightings: [] }
  if (bytes.length < 12 || bytes.length > MAX_PACKET || bytes.readUInt16BE(0) !== 0) {
    return empty
  }
  try {
    const response = (bytes.readUInt16BE(2) & 0x8000) !== 0
    const questions = bytes.readUInt16BE(4)
    const records = bytes.readUInt16BE(6) + bytes.readUInt16BE(8) + bytes.readUInt16BE(10)
    if (questions + records > 32) {
      return empty
    }
    let position = 12
    let query = false
    for (let i = 0; i < questions; i++) {
      const question = readName(bytes, position)
      query ||= question.name === SERVICE && bytes.readUInt16BE(question.end) === PTR
      position = question.end + 4
    }
    if (!response) {
      return { query, sightings: [] }
    }
    const instances = new Map<string, number>()
    const services = new Map<string, { port: number; ttl: number; target: string }>()
    const targets = new Map<string, number>()
    for (let i = 0; i < records; i++) {
      const { name, end } = readName(bytes, position)
      const type = bytes.readUInt16BE(end)
      const recordClass = bytes.readUInt16BE(end + 2) & 0x7fff
      const ttl = Math.min(TTL, bytes.readUInt32BE(end + 4))
      const data = end + 10
      position = data + bytes.readUInt16BE(end + 8)
      if (position > bytes.length) {
        return empty
      }
      if (recordClass !== 1) {
        continue
      }
      if (type === PTR && name === SERVICE) {
        const target = readName(bytes, data)
        if (target.end === position && target.name.endsWith(`.${SERVICE}`)) {
          instances.set(target.name, ttl)
        }
      } else if (type === SRV && position >= data + 7) {
        const target = readName(bytes, data + 6)
        const port = bytes.readUInt16BE(data + 4)
        if (target.end === position && port > 0) {
          services.set(name, { port, ttl, target: target.name })
        }
      } else if (
        type === A &&
        position === data + 4 &&
        bytes.subarray(data, position).join('.') === address
      ) {
        targets.set(name, ttl)
      }
    }
    const sightings: Sighting[] = []
    for (const [name, ttl] of instances) {
      const instance = name.slice(0, -(SERVICE.length + 1))
      const service = services.get(name)
      if (!service || !ALLOWED_INSTANCE.test(instance) || service.target !== `${instance}.local`) {
        continue
      }
      const addressTtl = targets.get(service.target)
      if (addressTtl !== undefined) {
        sightings.push({
          instance,
          port: service.port,
          ttl: Math.min(ttl, service.ttl, addressTtl)
        })
      }
    }
    return { query: false, sightings }
  } catch {
    return empty
  }
}
