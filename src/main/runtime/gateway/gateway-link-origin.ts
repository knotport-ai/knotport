// Computer side of the gateway link: the cloud gateway this computer uses now, and the ones it has
// left. A gateway it left is never dropped in silence: the owner chooses whether to remove it, and
// until phones have heard of the change they can still arrive through it.
import { randomBytes, randomUUID } from 'node:crypto'
import {
  GATEWAY_LINK_SCHEMA_VERSION,
  GATEWAY_LINK_TUNNEL_PATH,
  decodeGatewayLinkOffer,
  type GatewayLinkStatus
} from '../../../shared/gateway/gateway-link-v1'
import { gatewayLinkHandshake } from './gateway-link-connection'
import { GatewayNetworkRefusal, gatewayGrantRefusal } from './gateway-network-error'
import type { GatewayLinkFormerEntry, GatewayLinkOriginEntry } from './gateway-link-store'
import { CARRY_MS, type LinkChoice, invalid, sendAndClose } from './gateway-link-lifecycle'
import { GatewayLinkPublicAccess } from './gateway-link-public-access'

export class GatewayLinkOrigin extends GatewayLinkPublicAccess {
  tunnelEndpoint(): string | undefined {
    const entry = this.current?.entry
    return entry?.tunnelToken
      ? `${entry.url}${GATEWAY_LINK_TUNNEL_PATH}${entry.tunnelToken}`
      : undefined
  }

  /** Redeems a code and either activates the gateway or saves it for later. */
  join(code: string, activate = true): Promise<GatewayLinkStatus> {
    return this.exclusive(async () => {
      const offer = decodeGatewayLinkOffer(code)
      if (!offer) {
        throw invalid(
          'That is not a gateway link code. Copy the whole code the cloud gateway printed.',
          'invalid_code'
        )
      }
      if (offer.expiresAt <= this.options.now()) {
        throw invalid('That code has expired. Ask the cloud gateway for a new one.', 'expired_code')
      }
      if (
        !activate &&
        this.current?.entry.relayGatewayId === offer.gatewayId &&
        !this.current.entry.open
      ) {
        return this.status()
      }
      const { gatewayId, displayLabel } = await this.options.descriptor()
      if (offer.gatewayId === gatewayId) {
        throw invalid('A gateway cannot be linked to itself.', 'self_link')
      }
      const linkId = randomUUID()
      const secret = randomBytes(32).toString('base64url')
      const ready = await gatewayLinkHandshake(
        offer.url,
        {
          type: 'enroll',
          schemaVersion: GATEWAY_LINK_SCHEMA_VERSION,
          ticket: offer.ticket,
          linkId,
          secret,
          gatewayId,
          displayLabel
        },
        this.options.maxPayload
      )
      if (this.closed) {
        ready.socket.terminate()
        throw new GatewayNetworkRefusal('gateway_unavailable', 'The gateway link is closed.')
      }
      if (ready.control.relayGatewayId !== offer.gatewayId) {
        ready.socket.terminate()
        throw invalid(
          'The cloud gateway that answered is not the one that issued this code.',
          'wrong_gateway'
        )
      }
      const entry: GatewayLinkOriginEntry = {
        linkId,
        url: offer.url,
        secret,
        relayGatewayId: ready.control.relayGatewayId,
        relayLabel: ready.control.relayLabel,
        tunnelToken: ready.control.tunnelToken,
        linkedAt: this.options.now()
      }
      if (activate) {
        const next = this.connection(entry)
        await this.replaceCurrent(next, () => next.start(ready.socket))
      } else {
        // Mark the new enrollment idle on the relay, even though it has not carried any phones.
        sendAndClose(ready.socket, { type: 'release', carry: false })
        await this.saveInactive(entry)
      }
      return this.status()
    })
  }

  private async saveInactive(entry: GatewayLinkOriginEntry): Promise<void> {
    const gatewayId = entry.relayGatewayId
    const saved: GatewayLinkFormerEntry = {
      ...entry,
      state: 'kept',
      carryUntil: 0,
      otherComputers: null
    }
    await this.options.store.update((state) => ({
      ...state,
      former: [...(state.former ?? []).filter((link) => link.relayGatewayId !== gatewayId), saved],
      removed: state.removed?.filter((id) => id !== gatewayId)
    }))
    for (const former of this.former.filter((link) => link.entry.relayGatewayId === gatewayId)) {
      this.discard(former)
    }
    this.former.push({ entry: saved, connection: null })
    this.removed = this.removed.filter((id) => id !== gatewayId)
    this.options.changed()
  }

  /** Goes back to a gateway this computer left but kept. The present one stays if that fails. */
  use(gatewayId: string): Promise<GatewayLinkStatus> {
    return this.exclusive(async () => {
      const former = this.keptGateway(gatewayId)
      const {
        state: _,
        carryUntil: _until,
        otherComputers: _others,
        otherPhones: _phones,
        ...entry
      } = former.entry
      let next = former.connection
      let start = (): void => {}
      if (!next?.connected) {
        const ready = await gatewayLinkHandshake(
          entry.url,
          {
            type: 'resume',
            schemaVersion: GATEWAY_LINK_SCHEMA_VERSION,
            linkId: entry.linkId,
            secret: entry.secret
          },
          this.options.maxPayload
        )
        if (this.closed) {
          ready.socket.terminate()
          throw new GatewayNetworkRefusal('gateway_unavailable', 'The gateway link is closed.')
        }
        if (ready.control.relayGatewayId !== entry.relayGatewayId) {
          ready.socket.terminate()
          throw invalid(
            'The cloud gateway that answered is not the saved gateway.',
            'wrong_gateway'
          )
        }
        next?.close()
        const { tunnelToken, relayLabel } = ready.control
        const fresh = this.connection({ ...entry, tunnelToken, relayLabel })
        next = fresh
        start = () => fresh.start(ready.socket)
      }
      former.connection = null
      const reclaimed = next
      await this.replaceCurrent(reclaimed, () => {
        start()
        reclaimed.claim()
      })
      return this.status()
    })
  }

  /**
   * Switches from the owner's linked gateway to the address they saved, and keeps the linked one for
   * later. The present gateway stays if the address does not answer.
   */
  usePublic(): Promise<GatewayLinkStatus> {
    const before = this.current
    if (!before || before.entry.open) {
      return this.setPublic(true)
    }
    return this.exclusive(async () => {
      const current = this.current
      const url = this.publicUrl
      if (url === null) {
        throw invalid('Enter the address of a gateway first.', 'address_required')
      }
      const { socket, entry } = await this.handshakePublic(url)
      if (this.closed) {
        socket.terminate()
        throw new GatewayNetworkRefusal('gateway_unavailable', 'The gateway link is closed.')
      }
      if (!current || current.entry.relayGatewayId === entry.relayGatewayId) {
        // The address leads to the gateway already in use; its own link is the better one.
        sendAndClose(socket, { type: 'leave' })
        return this.status()
      }
      await this.savePublic({ publicAccess: true, publicUrl: url })
      const left = this.leaveBehind(current, this.options.now() + CARRY_MS)
      const next = this.connection(entry)
      this.current = next
      next.start(socket)
      await this.save()
      if (left) {
        await this.checkUse(left)
      }
      this.options.changed()
      return this.status()
    })
  }

  /** Forgets the address the owner entered, after letting go of a gateway reached through it. */
  clearPublic(): Promise<GatewayLinkStatus> {
    return this.exclusive(async () => {
      await this.savePublic({ publicAccess: false, publicUrl: null })
      clearTimeout(this.retry)
      this.lastError = undefined
      if (this.current?.entry.open) {
        await this.leaveCurrent()
      }
      this.options.changed()
      return this.status()
    })
  }

  leave(): Promise<{ left: boolean }> {
    return this.exclusive(() => this.leaveCurrent('remove'))
  }

  /** The owner's answer about a gateway this computer left, given here or on a phone. */
  settle(
    gatewayId: string,
    choice: LinkChoice,
    { admit, includeCurrent = false }: { admit?: () => boolean; includeCurrent?: boolean } = {}
  ): Promise<GatewayLinkStatus> {
    return this.exclusive(async () => {
      if (admit && !admit()) {
        throw gatewayGrantRefusal()
      }
      if (
        includeCurrent &&
        this.current?.entry.relayGatewayId === gatewayId &&
        !this.current.entry.open
      ) {
        await this.leaveCurrent(choice, { disablePublicFallback: true })
        return this.status()
      }
      if (choice === 'remove' && this.removed.includes(gatewayId)) {
        return this.status()
      }
      await this.settleSaved(this.keptGateway(gatewayId), choice)
      return this.status()
    })
  }
}
