import type { RuntimeClient } from '../runtime/client'
import { RuntimeClientError } from '../runtime/connection/types'

/** Pairing administration belongs to the server's own user; a paired connection never manages access. */
export function requirePairingOwner(client: RuntimeClient): void {
  if (client.isRemote) {
    throw new RuntimeClientError(
      'forbidden',
      'Run this command in a shell on the server as the user running Knotport. An SSH shell works. Use --environment local on the server to override a paired selection.'
    )
  }
}
