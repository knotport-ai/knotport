import { toast } from 'sonner'
import type { Translate } from '@/i18n/use-translate'
import type {
  AvatarDescriptor,
  PeopleAccountProfile,
  PeopleAccountProfilePatch,
  PeopleAvatarMutation,
  PeopleProfileUpdateError
} from '../../../../../../shared/conversations/people'
import { AvatarFileError } from './avatar-file-to-data-url'
import {
  formatProfileUpdateError,
  syncProfileToLocalStore,
  type FieldErrors
} from './knotport-profile-draft'

function isAvatarVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function isAvatarVersionConflictError(error: PeopleProfileUpdateError): boolean {
  return (
    error.kind === 'validation' &&
    (error.code === 'avatar_conflict' || error.code === 'invalid_avatar_version')
  )
}

async function fetchLatestAccountProfile(): Promise<
  | { ok: true; profile: PeopleAccountProfile; version: number }
  | { ok: false; error: PeopleProfileUpdateError }
  | null
> {
  if (typeof window.api?.people?.accountProfile !== 'function') {
    return null
  }
  const fetched = await window.api.people.accountProfile()
  if (!fetched.ok) {
    return { ok: false, error: fetched.error }
  }
  return {
    ok: true,
    profile: fetched.value,
    version: isAvatarVersion(fetched.value.avatar.version) ? fetched.value.avatar.version : 0
  }
}

export function formatAvatarFileError(error: unknown, t: Translate): string {
  if (error instanceof AvatarFileError) {
    if (error.code === 'invalid_type') {
      return t('settings.knotportAccount.invalidAvatarFile', 'Choose a PNG, JPEG, or WebP image.')
    }
    if (error.code === 'file_too_large') {
      return t('settings.knotportAccount.avatarFileTooLarge', 'Choose an image smaller than 10 MB.')
    }
  }
  return t('settings.knotportAccount.avatarUploadFailed', 'Could not update avatar.')
}

export async function runAvatarMutationRequest(args: {
  userId: string
  mutation: PeopleAvatarMutation
  expectedVersion?: number
  optimisticAvatar?: AvatarDescriptor | null
  setIsUpdatingAvatar: (busy: boolean) => void
  setAvatarDraft: (avatar: AvatarDescriptor | null) => void
  setAvatarError: (error: string | null) => void
  onProfileRefreshed?: (profile: PeopleAccountProfile) => void
  onApplied: (profile: PeopleAccountProfile) => void
  t: Translate
}): Promise<void> {
  args.setIsUpdatingAvatar(true)
  args.setAvatarError(null)
  if (args.optimisticAvatar !== undefined) {
    args.setAvatarDraft(args.optimisticAvatar)
  }
  try {
    let expectedVersion = isAvatarVersion(args.expectedVersion)
      ? args.expectedVersion
      : isAvatarVersion(args.mutation.expectedVersion)
        ? args.mutation.expectedVersion
        : undefined
    if (expectedVersion === undefined) {
      const latest = await fetchLatestAccountProfile()
      if (latest && !latest.ok) {
        args.setAvatarDraft(null)
        args.setAvatarError(formatProfileUpdateError(latest.error, args.t).message)
        return
      }
      if (latest?.ok) {
        args.onProfileRefreshed?.(latest.profile)
        expectedVersion = latest.version
      } else {
        expectedVersion = 0
      }
    }

    const send = (version: number) =>
      window.api.people.updateAccountProfile({
        avatarMutation: { ...args.mutation, expectedVersion: version }
      })

    let result = await send(expectedVersion)
    if (!result.ok && isAvatarVersionConflictError(result.error)) {
      const refreshed = await fetchLatestAccountProfile()
      if (refreshed?.ok) {
        args.onProfileRefreshed?.(refreshed.profile)
        result = await send(refreshed.version)
      }
    }

    if (!result.ok) {
      args.setAvatarDraft(null)
      args.setAvatarError(formatProfileUpdateError(result.error, args.t).message)
      return
    }
    args.onApplied(result.value)
    syncProfileToLocalStore(args.userId, { avatar: result.value.avatar })
    toast.success(args.t('settings.knotportAccount.avatarUpdated', 'Avatar updated'))
  } catch (error) {
    args.setAvatarDraft(null)
    args.setAvatarError(
      error instanceof Error && error.message
        ? error.message
        : args.t('settings.knotportAccount.avatarUploadFailed', 'Could not update avatar.')
    )
  } finally {
    args.setIsUpdatingAvatar(false)
  }
}

export async function runProfileSaveRequest(args: {
  userId: string
  patch: PeopleAccountProfilePatch
  setIsSaving: (busy: boolean) => void
  setErrors: (errors: FieldErrors) => void
  applyServerProfile: (profile: PeopleAccountProfile) => void
  setJustSaved: (saved: boolean) => void
  t: Translate
}): Promise<void> {
  args.setIsSaving(true)
  args.setErrors({})
  try {
    const result = await window.api.people.updateAccountProfile(args.patch)
    if (!result.ok) {
      const formatted = formatProfileUpdateError(result.error, args.t)
      args.setErrors({ [formatted.field]: formatted.message })
      return
    }
    args.applyServerProfile(result.value)
    syncProfileToLocalStore(args.userId, {
      displayName: result.value.displayName,
      knotportId: result.value.knotportId,
      avatar: result.value.avatar
    })
    args.setJustSaved(true)
    toast.success(args.t('settings.knotportAccount.profileSaved', 'Profile saved'))
  } catch (error) {
    args.setErrors({
      form:
        error instanceof Error && error.message
          ? error.message
          : args.t('settings.knotportAccount.profileSaveFailed', 'Could not save profile.')
    })
  } finally {
    args.setIsSaving(false)
  }
}
