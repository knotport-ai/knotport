import { isAgentSessionId } from '../lifecycle/agent-session-record'
import { isTerminalHandle } from '../../terminal/terminal-handle-prefix'
import { KNOTPORT_SESSION_ADDRESS_PREFIX } from './knotport-session-address-prefix'

/** Knotport-minted structured session identity (record id/KNOTPORT_AGENT_SESSION_ID), never provider identity. Orchestration stores bare lineage-root ids after /clear,
 * not live replacement ids; derive mail spelling knotport_session_id:<id> alongside run:/dispatch: addresses.
 * Resolve execution location from records. PTYs have no id today; never use pane keys because later agents inherit panes. */

declare const knotportSessionIdBrand: unique symbol
declare const knotportSessionAddressBrand: unique symbol

/** A bare Knotport session id; only `isKnotportSessionId` and `parseKnotportSessionAddress` produce one. */
export type KnotportSessionId = string & { readonly [knotportSessionIdBrand]: true }
/** An `knotport_session_id:<id>` mail address; only `formatKnotportSessionAddress` produces one. */
export type KnotportSessionAddress = string & { readonly [knotportSessionAddressBrand]: true }

export function isKnotportSessionId(id: string): id is KnotportSessionId {
  return isAgentSessionId(id) && !isTerminalHandle(id)
}

/** A plain random UUID; the agent is on the record, never in the ID. */
export function createKnotportSessionId(randomUuid: () => string): KnotportSessionId {
  const id = randomUuid()
  // Always true for a UUID; the check brands the id without a type assertion.
  if (!isKnotportSessionId(id)) {
    throw new Error(`Not a Knotport session id: ${id}`)
  }
  return id
}

export function formatKnotportSessionAddress(
  knotportSessionId: KnotportSessionId
): KnotportSessionAddress {
  const address = `${KNOTPORT_SESSION_ADDRESS_PREFIX}${knotportSessionId}`
  // Always true for a checked id; the check brands the address without a type assertion.
  if (!isKnotportSessionAddress(address)) {
    throw new Error(`Not a Knotport session id: ${knotportSessionId}`)
  }
  return address
}

/** The bare Knotport session id of an `knotport_session_id:<id>` address; anything else reads as null. */
export function parseKnotportSessionAddress(
  address: string | null | undefined
): KnotportSessionId | null {
  if (!address?.startsWith(KNOTPORT_SESSION_ADDRESS_PREFIX)) {
    return null
  }
  const id = address.slice(KNOTPORT_SESSION_ADDRESS_PREFIX.length)
  return isKnotportSessionId(id) ? id : null
}

function isKnotportSessionAddress(address: string): address is KnotportSessionAddress {
  return parseKnotportSessionAddress(address) !== null
}
