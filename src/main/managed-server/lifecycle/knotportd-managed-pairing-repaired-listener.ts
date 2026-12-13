let listener: (environmentId: string) => void | Promise<void> = () => {}

export function setManagedKnotportdPairingRepairedListener(
  next: (environmentId: string) => void | Promise<void>
): void {
  listener = next
}

export function notifyManagedKnotportdPairingRepaired(environmentId: string): void | Promise<void> {
  return listener(environmentId)
}
