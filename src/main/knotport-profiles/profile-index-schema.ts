import {
  KNOTPORT_PROFILE_INDEX_SCHEMA_VERSION,
  type KnotportProfileIndex,
  type KnotportProfileSummary
} from '../../shared/knotport-profiles/knotport-profiles'

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isProfileSummary(value: unknown): value is KnotportProfileSummary {
  if (!isObject(value)) {
    return false
  }
  const avatar = value.avatar
  const cloud = value.cloud
  return (
    typeof value.id === 'string' &&
    // Index IDs become path segments; reject traversal outside the profile directory.
    /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/.test(value.id) &&
    typeof value.name === 'string' &&
    value.name.length > 0 &&
    (value.kind === 'local' || value.kind === 'cloud-linked') &&
    typeof value.createdAt === 'number' &&
    typeof value.updatedAt === 'number' &&
    typeof value.lastOpenedAt === 'number' &&
    isObject(avatar) &&
    avatar.kind === 'initials' &&
    typeof avatar.initials === 'string' &&
    avatar.color === 'neutral' &&
    (cloud === undefined || isObject(cloud))
  )
}

export function normalizeProfileIndex(raw: unknown): KnotportProfileIndex | null {
  if (!isObject(raw) || !Array.isArray(raw.profiles)) {
    return null
  }
  const profiles = raw.profiles.filter(isProfileSummary).map((profile) => {
    const self = profile.cloud?.self
    if (self === undefined) {
      return profile
    }
    // Ignore damaged optional display data without rejecting the account or the local profile.
    if (
      isObject(self) &&
      (self.knotportId === undefined || typeof self.knotportId === 'string') &&
      (self.avatar === undefined ||
        (isObject(self.avatar) &&
          (self.avatar.source === 'generated'
            ? typeof self.avatar.seed === 'string'
            : self.avatar.source === 'uploaded' && typeof self.avatar.uploadedAsset === 'string')))
    ) {
      return profile
    }
    if (!profile.cloud) {
      return profile
    }
    const { self: _invalid, ...cloud } = profile.cloud
    return { ...profile, cloud }
  })
  const activeProfileId =
    typeof raw.activeProfileId === 'string' &&
    profiles.some((profile) => profile.id === raw.activeProfileId)
      ? raw.activeProfileId
      : profiles[0]?.id
  if (!activeProfileId) {
    return null
  }
  return {
    schemaVersion: KNOTPORT_PROFILE_INDEX_SCHEMA_VERSION,
    activeProfileId,
    profiles
  }
}
