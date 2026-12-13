import { hostname } from 'node:os'
import type { KnotportSignInServer } from '../../shared/bots/host-knotport-sign-in'

/** This host's name for its signed-out copy when it is a headless Knotport server (`knotport serve`, knotportd),
 *  as `knotport auth login` names it; null on a computer with Knotport's window. */
export function knotportSignInServer(runtime: {
  servesWithoutWindow(): boolean
}): KnotportSignInServer {
  return runtime.servesWithoutWindow() ? hostname().slice(0, 256) : null
}
