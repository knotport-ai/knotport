import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { randomGlassAvatarSeed } from '@/components/knotport-profiles/AccountAvatar'
import { usePeople } from '@/components/people/use-people'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type {
  AvatarDescriptor,
  PeopleAccountProfile
} from '../../../../../../shared/conversations/people'
import { fileToAvatarDataUrl } from './avatar-file-to-data-url'
import {
  buildProfileDraft,
  lockedUntilDateLabel,
  sanitizeHandleInput,
  validateAndBuildProfilePatch,
  type FieldErrors,
  type ProfileDraft
} from './knotport-profile-draft'
import {
  formatAvatarFileError,
  runAvatarMutationRequest,
  runProfileSaveRequest
} from './knotport-profile-requests'

export { sanitizeHandleInput, type FieldErrors, type ProfileDraft }

export function useKnotportProfileEditor() {
  const t = useTranslate()
  const locale = useIntlLocale()
  const cloud = useAppStore((s) => s.knotportProfileAuthStatus?.cloud)
  const savedAccounts = useAppStore((s) => s.savedKnotportAccounts)
  const { snapshot: peopleSnapshot } = usePeople()
  const readyPeople = peopleSnapshot.kind === 'ready' ? peopleSnapshot : null
  const activeSaved = useMemo(
    () => savedAccounts.find((item) => item.userId === cloud?.userId) ?? null,
    [savedAccounts, cloud?.userId]
  )
  const systemTimeZone = useMemo(() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
    } catch {
      return 'UTC'
    }
  }, [])

  const [profile, setProfile] = useState<PeopleAccountProfile | null>(null)
  const profileRef = useRef<PeopleAccountProfile | null>(null)
  const profileMutationSeqRef = useRef(0)
  const [baseline, setBaseline] = useState<ProfileDraft>(() =>
    buildProfileDraft(null, cloud, readyPeople?.myHandle ?? activeSaved?.knotportId ?? null)
  )
  const [draft, setDraft] = useState<ProfileDraft>(() =>
    buildProfileDraft(null, cloud, readyPeople?.myHandle ?? activeSaved?.knotportId ?? null)
  )
  const [avatarDraft, setAvatarDraft] = useState<AvatarDescriptor | null>(null)
  const [avatarError, setAvatarError] = useState<string | null>(null)
  const [isUpdatingAvatar, setIsUpdatingAvatar] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [justSaved, setJustSaved] = useState(false)
  const [errors, setErrors] = useState<FieldErrors>({})

  const setSyncedProfile = useCallback((next: PeopleAccountProfile | null) => {
    profileRef.current = next
    setProfile(next)
  }, [])

  const applyServerProfile = useCallback(
    (next: PeopleAccountProfile) => {
      setSyncedProfile(next)
      const nextDraft = buildProfileDraft(next, cloud, null)
      setBaseline(nextDraft)
      setDraft(nextDraft)
      setAvatarDraft(null)
      setAvatarError(null)
      setErrors({})
    },
    [cloud, setSyncedProfile]
  )

  useEffect(() => {
    const userId = cloud?.userId
    if (!userId) {
      return
    }
    let cancelled = false
    const loadSeq = ++profileMutationSeqRef.current
    const initial = buildProfileDraft(
      null,
      cloud,
      readyPeople?.myHandle ?? activeSaved?.knotportId ?? null
    )
    setSyncedProfile(null)
    setBaseline(initial)
    setDraft(initial)
    setAvatarDraft(null)
    setAvatarError(null)
    setErrors({})
    setJustSaved(false)
    if (typeof window.api?.people?.accountProfile === 'function') {
      void window.api.people
        .accountProfile()
        .then((result) => {
          if (!cancelled && result.ok && profileMutationSeqRef.current === loadSeq) {
            applyServerProfile(result.value)
          }
        })
        .catch(() => undefined)
    }
    return () => {
      cancelled = true
    }
  }, [cloud?.userId]) // eslint-disable-line react-hooks/exhaustive-deps

  const updateField = (key: keyof ProfileDraft, value: string): void => {
    setDraft((prev) => ({ ...prev, [key]: value }))
    setJustSaved(false)
    setErrors((prev) =>
      prev[key] || prev.form ? { ...prev, [key]: undefined, form: undefined } : prev
    )
  }

  const lockedUntil = lockedUntilDateLabel(profile?.knotportIdChangeAvailableAt, locale)
  const isDirty =
    draft.displayName.trim() !== baseline.displayName.trim() ||
    draft.knotportId.trim() !== baseline.knotportId.trim() ||
    draft.about.trim() !== baseline.about.trim() ||
    draft.website.trim() !== baseline.website.trim() ||
    draft.location.trim() !== baseline.location.trim() ||
    draft.timeZone.trim() !== baseline.timeZone.trim()

  const handleRandomizeAvatar = async (): Promise<void> => {
    if (!cloud || isUpdatingAvatar || isSaving) {
      return
    }
    const nextSeed = randomGlassAvatarSeed()
    const optimistic: AvatarDescriptor = { source: 'generated', style: 'glass', seed: nextSeed }
    setJustSaved(false)
    if (typeof window.api?.people?.updateAccountProfile !== 'function') {
      setAvatarDraft(optimistic)
      return
    }
    profileMutationSeqRef.current += 1
    await runAvatarMutationRequest({
      userId: cloud.userId,
      mutation: { mode: 'generated', style: 'glass', seed: nextSeed },
      expectedVersion: profileRef.current?.avatar.version,
      optimisticAvatar: optimistic,
      setIsUpdatingAvatar,
      setAvatarDraft,
      setAvatarError,
      onProfileRefreshed: setSyncedProfile,
      onApplied: (updated) => {
        setSyncedProfile(updated)
        setAvatarDraft(null)
      },
      t
    })
  }

  const handleUploadAvatarFile = async (file: File): Promise<void> => {
    if (!cloud || isUpdatingAvatar || isSaving) {
      return
    }
    setAvatarError(null)
    setIsUpdatingAvatar(true)
    let uploadedAsset: string
    try {
      uploadedAsset = await fileToAvatarDataUrl(file)
    } catch (error) {
      setAvatarError(formatAvatarFileError(error, t))
      setIsUpdatingAvatar(false)
      return
    }

    const optimistic: AvatarDescriptor = { source: 'uploaded', uploadedAsset }
    setJustSaved(false)
    if (typeof window.api?.people?.updateAccountProfile !== 'function') {
      setAvatarDraft(optimistic)
      setIsUpdatingAvatar(false)
      return
    }
    profileMutationSeqRef.current += 1
    await runAvatarMutationRequest({
      userId: cloud.userId,
      mutation: { mode: 'uploaded', uploadedAsset },
      expectedVersion: profileRef.current?.avatar.version,
      optimisticAvatar: optimistic,
      setIsUpdatingAvatar,
      setAvatarDraft,
      setAvatarError,
      onProfileRefreshed: setSyncedProfile,
      onApplied: (updated) => {
        setSyncedProfile(updated)
        setAvatarDraft(null)
      },
      t
    })
  }

  const handleRemoveUploadedAvatar = async (): Promise<void> => {
    if (!cloud || isUpdatingAvatar || isSaving) {
      return
    }
    setJustSaved(false)
    if (typeof window.api?.people?.updateAccountProfile !== 'function') {
      return
    }
    profileMutationSeqRef.current += 1
    await runAvatarMutationRequest({
      userId: cloud.userId,
      mutation: { mode: 'remove_upload' },
      expectedVersion: profileRef.current?.avatar.version,
      setIsUpdatingAvatar,
      setAvatarDraft,
      setAvatarError,
      onProfileRefreshed: setSyncedProfile,
      onApplied: (updated) => {
        setSyncedProfile(updated)
        setAvatarDraft(null)
      },
      t
    })
  }

  const handleSave = async (): Promise<void> => {
    if (!cloud || isSaving || !isDirty) {
      return
    }
    const built = validateAndBuildProfilePatch({
      draft,
      baseline,
      lockedUntil,
      avatarSeedDraft: null,
      t
    })
    if (!built.ok) {
      setErrors(built.errors)
      return
    }
    await runProfileSaveRequest({
      userId: cloud.userId,
      patch: built.patch,
      setIsSaving,
      setErrors,
      applyServerProfile,
      setJustSaved,
      t
    })
  }

  return {
    cloud,
    profile,
    activeSaved,
    readyPeople,
    draft,
    errors,
    avatarDraft,
    avatarError,
    isUpdatingAvatar,
    isSaving,
    justSaved,
    isDirty,
    lockedUntil,
    systemTimeZone,
    updateField,
    handleRandomizeAvatar,
    handleUploadAvatarFile,
    handleRemoveUploadedAvatar,
    handleSave
  }
}
