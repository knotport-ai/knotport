import { isKnotportSessionId, type KnotportSessionId } from './knotport-session-address'

/** A literal Knotport session id for a test, checked by the same predicate production uses. */
export function testKnotportSessionId(id: string): KnotportSessionId {
  if (!isKnotportSessionId(id)) {
    throw new Error(`Not a Knotport session id: ${id}`)
  }
  return id
}
