// The link from the system that waits on this computer. Startup keeps it, and accepting an invite uses it up;
// a host without such links leaves this slot empty.

export type SavedInvites = {
  /** Runs `accept`, and forgets the invite waiting on this computer once it worked. */
  accept: <T>(invite: string, accept: () => Promise<T>) => Promise<T>
}

let active: SavedInvites | null = null

export function installSavedInvites(saved: SavedInvites): void {
  active = saved
}

export const activeSavedInvites: SavedInvites = {
  accept: (invite, accept) => (active ? active.accept(invite, accept) : accept())
}
