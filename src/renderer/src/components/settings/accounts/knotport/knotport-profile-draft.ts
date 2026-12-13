import type { Translate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type {
  AvatarDescriptor,
  PeopleAccountProfile,
  PeopleAccountProfilePatch,
  PeopleProfileErrorField,
  PeopleProfileUpdateError
} from '../../../../../../shared/conversations/people'
import type { KnotportProfileCloudSummary } from '../../../../../../shared/knotport-profiles/knotport-profiles'

export type ProfileDraft = {
  displayName: string
  knotportId: string
  about: string
  website: string
  location: string
  timeZone: string
}

export type FieldErrors = Partial<Record<PeopleProfileErrorField, string>>

export function sanitizeHandleInput(raw: string): string {
  return raw
    .replace(/^@+/, '')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 30)
}

function handleDraftFromProfile(
  knotportId: string | null | undefined,
  accountNumber: string | null | undefined
): string {
  const clean = knotportId?.trim().replace(/^@/, '') ?? ''
  if (
    !clean ||
    (accountNumber && clean === accountNumber.trim()) ||
    (!accountNumber && /^\d{9}$/.test(clean))
  ) {
    return ''
  }
  return clean
}

export function buildProfileDraft(
  profile: PeopleAccountProfile | null,
  cloud: KnotportProfileCloudSummary | undefined,
  fallbackHandle: string | null
): ProfileDraft {
  return {
    displayName: profile?.displayName?.trim() ?? cloud?.displayName?.trim() ?? '',
    knotportId: handleDraftFromProfile(
      profile?.knotportId ?? fallbackHandle,
      profile?.accountNumber
    ),
    about: profile?.about ?? '',
    website: profile?.website ?? '',
    location: profile?.location ?? '',
    timeZone: profile?.timeZone ?? ''
  }
}

export function lockedUntilDateLabel(
  iso: string | null | undefined,
  locale: string
): string | null {
  if (!iso) {
    return null
  }
  const timestamp = Date.parse(iso)
  if (!Number.isFinite(timestamp) || timestamp <= Date.now()) {
    return null
  }
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  }).format(new Date(timestamp))
}

export function formatProfileUpdateError(
  error: PeopleProfileUpdateError,
  t: Translate
): { field: PeopleProfileErrorField; message: string } {
  if (error.kind === 'validation') {
    const field = error.field ?? 'form'
    if (error.message) {
      return { field, message: error.message }
    }
    const code = error.code?.toLowerCase() ?? ''
    if (code.includes('taken')) {
      return {
        field: 'knotportId',
        message: t(
          'settings.knotportAccount.handleTakenError',
          'That Knotport ID is already taken.'
        )
      }
    }
    if (code.includes('locked') || code.includes('cooldown')) {
      return {
        field: 'knotportId',
        message: t(
          'settings.knotportAccount.handleCooldownError',
          'Your Knotport ID cannot be changed yet.'
        )
      }
    }
    if (field === 'knotportId') {
      return {
        field: 'knotportId',
        message: t(
          'settings.knotportAccount.invalidHandle',
          'Use 3 to 30 letters or numbers, including at least one letter.'
        )
      }
    }
    if (field === 'website') {
      return {
        field: 'website',
        message: t('settings.knotportAccount.invalidWebsiteShort', 'Enter a valid website URL.')
      }
    }
    return {
      field,
      message: t(
        'settings.knotportAccount.checkFieldError',
        'Check the highlighted field and try again.'
      )
    }
  }
  if (error.kind === 'rate-limited') {
    return {
      field: 'form',
      message: t(
        'settings.knotportAccount.rateLimitedError',
        'Too many updates. Try again in {{seconds}}s.',
        { seconds: error.retryAfterSeconds }
      )
    }
  }
  if (error.kind === 'off') {
    return {
      field: 'form',
      message: t(
        'settings.knotportAccount.signInRequiredError',
        'Sign in to Knotport to update your profile.'
      )
    }
  }
  return {
    field: 'form',
    message: t(
      'settings.knotportAccount.unreachableProfileError',
      'Could not reach Knotport to save your profile.'
    )
  }
}

export function validateAndBuildProfilePatch(args: {
  draft: ProfileDraft
  baseline: ProfileDraft
  lockedUntil: string | null
  avatarSeedDraft: string | null
  t: Translate
}): { ok: true; patch: PeopleAccountProfilePatch } | { ok: false; errors: FieldErrors } {
  const { draft, baseline, lockedUntil, avatarSeedDraft, t } = args
  const cleanName = draft.displayName.trim()
  if (!cleanName) {
    return {
      ok: false,
      errors: {
        displayName: t('settings.knotportAccount.displayNameRequired', 'Enter a display name.')
      }
    }
  }
  const cleanHandle = draft.knotportId.trim()
  if (
    cleanHandle &&
    (!/^[A-Za-z0-9_-]{3,30}$/.test(cleanHandle) || !/[A-Za-z]/.test(cleanHandle))
  ) {
    return {
      ok: false,
      errors: {
        knotportId: t(
          'settings.knotportAccount.invalidHandle',
          'Use 3 to 30 letters or numbers, including at least one letter.'
        )
      }
    }
  }
  const cleanWebsite = draft.website.trim()
  if (cleanWebsite) {
    try {
      const parsed = new URL(cleanWebsite)
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Error('protocol')
      }
    } catch {
      return {
        ok: false,
        errors: {
          website: t(
            'settings.knotportAccount.invalidWebsite',
            'Enter a full URL starting with https://.'
          )
        }
      }
    }
  }
  return {
    ok: true,
    patch: {
      ...(cleanName !== baseline.displayName.trim() ? { displayName: cleanName } : {}),
      ...(cleanHandle !== baseline.knotportId.trim() && !lockedUntil
        ? { knotportId: cleanHandle }
        : {}),
      ...(draft.about.trim() !== baseline.about.trim() ? { about: draft.about.trim() } : {}),
      ...(cleanWebsite !== baseline.website.trim() ? { website: cleanWebsite } : {}),
      ...(draft.location.trim() !== baseline.location.trim()
        ? { location: draft.location.trim() }
        : {}),
      ...(draft.timeZone.trim() !== baseline.timeZone.trim()
        ? { timeZone: draft.timeZone.trim() }
        : {}),
      ...(avatarSeedDraft
        ? { avatarMutation: { mode: 'generated', style: 'glass', seed: avatarSeedDraft } }
        : {})
    }
  }
}

export function syncProfileToLocalStore(
  userId: string,
  patch: { displayName?: string | null; knotportId?: string | null; avatar?: AvatarDescriptor }
): void {
  const state = useAppStore.getState()
  const currentAuth = state.knotportProfileAuthStatus
  if (!currentAuth?.cloud || currentAuth.cloud.userId !== userId) {
    return
  }
  const nextDisplayName =
    patch.displayName === undefined
      ? currentAuth.cloud.displayName
      : patch.displayName?.trim() || undefined
  const hasEntry = state.savedKnotportAccounts.some((entry) => entry.userId === userId)
  const nextSavedAccounts = hasEntry
    ? state.savedKnotportAccounts.map((entry) =>
        entry.userId === userId
          ? {
              ...entry,
              displayName: nextDisplayName ?? entry.displayName,
              knotportId:
                patch.knotportId === undefined
                  ? entry.knotportId
                  : patch.knotportId?.trim() || undefined,
              avatar: patch.avatar ?? entry.avatar
            }
          : entry
      )
    : [
        {
          userId: currentAuth.cloud.userId,
          cloudProfileId: currentAuth.cloud.cloudProfileId,
          email: currentAuth.cloud.email,
          ...(nextDisplayName ? { displayName: nextDisplayName } : {}),
          ...(patch.knotportId?.trim() ? { knotportId: patch.knotportId.trim() } : {}),
          avatar: patch.avatar ?? {
            source: 'generated',
            style: 'glass',
            seed: currentAuth.cloud.userId
          },
          lastActiveAt: currentAuth.cloud.linkedAt || Date.now(),
          isActive: true
        },
        ...state.savedKnotportAccounts
      ]
  useAppStore.setState({
    knotportProfileAuthStatus: {
      ...currentAuth,
      cloud: { ...currentAuth.cloud, displayName: nextDisplayName }
    },
    savedKnotportAccounts: nextSavedAccounts
  })
}
