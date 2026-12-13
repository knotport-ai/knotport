// The Knotport profile this knotportd opened at startup, which it serves for the process's life.

let served: string | null = null

export function recordKnotportdServedProfile(profileId: string): void {
  served = profileId
}

/** Null before a profile opens: nothing is served yet. */
export function knotportdServedProfileId(): string | null {
  return served
}
