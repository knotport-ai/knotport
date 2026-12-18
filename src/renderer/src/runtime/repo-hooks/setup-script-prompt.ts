// Retain existing per-host dismissals when older profiles are loaded or moved.
const SETUP_SCRIPT_PROMPT_DISMISSAL_PREFIX = 'generation-v1:'

function getSetupScriptPromptDismissalKey(repoHostIdentity: string): string {
  return `${SETUP_SCRIPT_PROMPT_DISMISSAL_PREFIX}${repoHostIdentity}`
}

/** The repo of a dismissal key, host-qualified (`<host>\0<repoId>`) or legacy bare. */
export function getSetupScriptPromptDismissalRepoId(entry: string): string {
  const identity = entry.slice(SETUP_SCRIPT_PROMPT_DISMISSAL_PREFIX.length)
  return identity.slice(identity.indexOf('\0') + 1)
}

function isUnchangedDismissalList(
  value: unknown,
  next: readonly string[]
): value is readonly string[] {
  return (
    Array.isArray(value) &&
    value.length === next.length &&
    value.every((entry, index) => entry === next[index])
  )
}

export function filterSetupScriptPromptDismissalsToValidRepos(
  value: unknown,
  validRepoHostIdentities: Set<string>
): readonly string[] {
  const unambiguousIdentityByRepoId = new Map<string, string | null>()
  for (const identity of validRepoHostIdentities) {
    const separatorIndex = identity.indexOf('\0')
    const repoId = separatorIndex !== -1 ? identity.slice(separatorIndex + 1) : identity
    unambiguousIdentityByRepoId.set(
      repoId,
      unambiguousIdentityByRepoId.has(repoId) ? null : identity
    )
  }

  const next: string[] = []
  for (const entry of sanitizeSetupScriptPromptDismissals(value)) {
    const repoHostIdentity = entry.slice(SETUP_SCRIPT_PROMPT_DISMISSAL_PREFIX.length)
    const validIdentity = validRepoHostIdentities.has(repoHostIdentity)
      ? repoHostIdentity
      : unambiguousIdentityByRepoId.get(repoHostIdentity)
    if (validIdentity) {
      const validEntry = getSetupScriptPromptDismissalKey(validIdentity)
      if (!next.includes(validEntry)) {
        next.push(validEntry)
      }
    }
  }
  // No-op pruning must return the original array for Object.is subscribers on every catalog refresh; sanitize always allocates, even for valid/empty input.
  if (isUnchangedDismissalList(value, next)) {
    return value
  }
  return next
}

export function sanitizeSetupScriptPromptDismissals(value: unknown): readonly string[] {
  if (!Array.isArray(value)) {
    return []
  }

  const next: string[] = []
  for (const entry of value) {
    if (typeof entry !== 'string' || !entry.startsWith(SETUP_SCRIPT_PROMPT_DISMISSAL_PREFIX)) {
      continue
    }
    if (!next.includes(entry)) {
      next.push(entry)
    }
  }
  return next
}
