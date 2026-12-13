import { z } from 'zod'
import { lazyZodSchema } from '../schema/lazy-zod-schema'
import type { AccountId, AvatarDescriptor, PeopleAvatarMutation } from './people'

const AVATAR_SEED = /^[A-Za-z0-9_-]{1,128}$/

export const InlineAvatarWire = lazyZodSchema(() =>
  z.object({
    source: z.string().nullish(),
    style: z.string().nullish(),
    seed: z.string().nullish(),
    uploadedAsset: z.string().nullish(),
    version: z.number().int().min(0).nullish()
  })
)

function avatarVersionOf(
  avatarUrl: string | null | undefined,
  inlineAvatar?: z.infer<typeof InlineAvatarWire> | null
): number | undefined {
  if (
    typeof inlineAvatar?.version === 'number' &&
    Number.isInteger(inlineAvatar.version) &&
    inlineAvatar.version >= 0
  ) {
    return inlineAvatar.version
  }
  const value = avatarUrl?.trim() ?? ''
  if (!value) {
    return undefined
  }
  try {
    const marker = new URL(value)
    if (marker.protocol !== 'knotport-avatar:' && marker.protocol !== 'kordi-avatar:') {
      return undefined
    }
    const rawVersion = marker.searchParams.get('version')
    if (rawVersion !== null && /^\d+$/.test(rawVersion)) {
      const parsed = Number(rawVersion)
      if (Number.isSafeInteger(parsed) && parsed >= 0) {
        return parsed
      }
    }
  } catch {
    // Ignore non-URL avatar values.
  }
  return undefined
}

export function avatarDescriptorOf(
  avatarUrl: string | null | undefined,
  account: AccountId,
  inlineAvatar?: z.infer<typeof InlineAvatarWire> | null
): AvatarDescriptor {
  const version = avatarVersionOf(avatarUrl, inlineAvatar)
  const versionField = version !== undefined ? { version } : {}
  if (inlineAvatar?.source === 'uploaded') {
    const asset = inlineAvatar.uploadedAsset?.trim() ?? ''
    if (asset.toLowerCase().startsWith('data:image/')) {
      return { source: 'uploaded', uploadedAsset: asset, ...versionField }
    }
  }
  if (inlineAvatar?.source === 'generated') {
    const seed = inlineAvatar.seed?.trim() ?? ''
    if (seed && AVATAR_SEED.test(seed)) {
      return { source: 'generated', style: 'glass', seed, ...versionField }
    }
  }
  const value = avatarUrl?.trim() ?? ''
  if (value.toLowerCase().startsWith('data:image/')) {
    return { source: 'uploaded', uploadedAsset: value, ...versionField }
  }
  try {
    const marker = value ? new URL(value) : null
    if (marker?.protocol === 'knotport-avatar:' || marker?.protocol === 'kordi-avatar:') {
      if (marker.hostname === 'uploaded') {
        return { source: 'uploaded', uploadedAsset: value, ...versionField }
      }
      const seed = marker.pathname.split('/').filter(Boolean)[1]
      if (seed && AVATAR_SEED.test(seed)) {
        return { source: 'generated', style: 'glass', seed, ...versionField }
      }
    }
  } catch {
    // Fallback to generated account seed below.
  }
  return { source: 'generated', style: 'glass', seed: account, ...versionField }
}

export function personAvatarDescriptorOf(
  avatarUrl: string | null | undefined,
  account: AccountId,
  inlineAvatar?: z.infer<typeof InlineAvatarWire> | null
): AvatarDescriptor {
  const full = avatarDescriptorOf(avatarUrl, account, inlineAvatar)
  return full.source === 'generated'
    ? { source: 'generated', seed: full.seed }
    : { source: 'uploaded', uploadedAsset: full.uploadedAsset }
}

export function avatarMutationBody(mutation: PeopleAvatarMutation): Record<string, unknown> {
  const expectedVersion =
    typeof mutation.expectedVersion === 'number' &&
    Number.isInteger(mutation.expectedVersion) &&
    mutation.expectedVersion >= 0
      ? { expectedVersion: mutation.expectedVersion }
      : {}
  if (mutation.mode === 'uploaded') {
    return {
      action: 'upload',
      uploadedAsset: mutation.uploadedAsset.trim(),
      ...expectedVersion
    }
  }
  if (mutation.mode === 'remove_upload') {
    return { action: 'remove_upload', ...expectedVersion }
  }
  return {
    action: 'regenerate',
    seed: mutation.seed.trim(),
    ...expectedVersion
  }
}
