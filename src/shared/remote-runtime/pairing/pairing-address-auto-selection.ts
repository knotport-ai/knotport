import { isTailnetIPv4Address } from '../../network/tailnet-address'

export type PairingNetworkInterface = {
  name: string
  address: string
  hasDefaultRoute?: boolean
}

// Why: known bridge labels are host-local, while vEthernet needs positive route evidence because
// External Switch management adapters are reachable; subnets overlap real corporate LANs.
const VIRTUAL_BRIDGE_INTERFACE_PATTERN =
  /^(?:docker|br-|virbr|vmnet|vboxnet|veth|lxcbr|cni|flannel|cali|bridge)|VMware Network Adapter|VirtualBox Host-Only/i
const HYPER_V_INTERFACE_PATTERN = /^vEthernet /i
const HOST_LOCAL_HYPER_V_INTERFACE_PATTERN =
  /^vEthernet \((?:Default Switch|WSL(?: \(Hyper-V firewall\))?)\)$/i

export function isVirtualBridgeInterface(name: string, hasDefaultRoute?: boolean): boolean {
  if (HOST_LOCAL_HYPER_V_INTERFACE_PATTERN.test(name)) {
    return true
  }
  if (HYPER_V_INTERFACE_PATTERN.test(name)) {
    return hasDefaultRoute !== true
  }
  return VIRTUAL_BRIDGE_INTERFACE_PATTERN.test(name)
}

/** More than these would only make the pairing QR harder to scan. */
const MAX_REACHABLE_INTERFACES = 4

/** The networks a phone can share with this computer; host-local bridges such as Docker's are not. */
export function reachablePairingInterfaces<T extends PairingNetworkInterface>(
  interfaces: readonly T[]
): T[] {
  return interfaces
    .filter(
      (iface) =>
        !iface.address.includes(':') && !isVirtualBridgeInterface(iface.name, iface.hasDefaultRoute)
    )
    .slice(0, MAX_REACHABLE_INTERFACES)
}

// Share QR and picker selection to avoid advertising a different address. Bridges remain manually selectable.
// Undefined omits direct addressing: Relay carries its own invite, while LAN-only pairing refuses.
export function selectAutoAdvertisedPairingAddress(
  interfaces: readonly PairingNetworkInterface[]
): string | undefined {
  const advertisable = interfaces.filter(
    (iface) => !isVirtualBridgeInterface(iface.name, iface.hasDefaultRoute)
  )
  return (
    advertisable.find((iface) => isTailnetIPv4Address(iface.address))?.address ??
    advertisable[0]?.address
  )
}
