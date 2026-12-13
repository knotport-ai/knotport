import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { useEffectiveSavedAccounts } from '@/components/knotport-profiles/AccountAvatar'
import { usePeople } from '@/components/people/use-people'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import {
  hasLocalProfileCardContent,
  type LocalAgentMarkdownSource,
  type LocalProfileCard
} from '../../../../../../shared/knotport-profiles/local-profile-card'
import { DEFAULT_PROFILE_CARD_DESIGN } from '../../../../../../shared/knotport-profiles/profile-card-look'
import {
  buildNormalizedCardSaveInput,
  cardToDraft,
  isProfileCardDraftDirty,
  notifyLocalProfileCardChanged,
  parseFocusAreasInput,
  parseWorkingStyleInput,
  syncCloudProfileBio,
  toggleStringSetItem,
  type LocalProfileCardSaveInput,
  type ProfileCardDraft
} from './local-profile-card-sync'

export type { ProfileCardDraft }

export function useLocalProfileCardEditor() {
  const t = useTranslate()
  const cloud = useAppStore((s) => s.knotportProfileAuthStatus?.cloud)
  const savedAccounts = useEffectiveSavedAccounts()
  const activeSaved = savedAccounts.find((entry) => entry.isActive) ?? null
  const { snapshot: peopleSnapshot } = usePeople()
  const readyPeople = peopleSnapshot.kind === 'ready' ? peopleSnapshot : null

  const [savedCard, setSavedCard] = useState<LocalProfileCard | null>(null)
  const [draft, setDraft] = useState<ProfileCardDraft>(() => cardToDraft(null))
  const [sources, setSources] = useState<LocalAgentMarkdownSource[] | null>(null)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [isScanning, setIsScanning] = useState(false)
  const [isBuilding, setIsBuilding] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [justSaved, setJustSaved] = useState(false)
  const [scanError, setScanError] = useState<string | null>(null)
  const [buildError, setBuildError] = useState<string | null>(null)
  const [lastAgentLabel, setLastAgentLabel] = useState<string | null>(null)

  const applySavedCard = (card: LocalProfileCard | null): void => {
    setSavedCard(card)
    setDraft(cardToDraft(card))
  }

  useEffect(() => {
    let cancelled = false
    if (typeof window.api?.profileCard?.getLocalProfileCard !== 'function') {
      return
    }
    void window.api.profileCard
      .getLocalProfileCard()
      .then((card) => {
        if (!cancelled) {
          applySavedCard(card)
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])

  const parsedFocusAreas = useMemo(
    () => parseFocusAreasInput(draft.focusAreasText),
    [draft.focusAreasText]
  )
  const parsedWorkingStyle = useMemo(
    () => parseWorkingStyleInput(draft.workingStyleText),
    [draft.workingStyleText]
  )

  const fallbackName = cloud?.displayName || activeSaved?.displayName || ''
  const displayName =
    savedCard?.displayName?.trim() ||
    fallbackName.trim() ||
    cloud?.email ||
    t('auto.components.settings.knotportAccount.account', 'Knotport account')
  const publicHandle =
    activeSaved?.knotportId?.trim().replace(/^@/, '') ||
    readyPeople?.myHandle?.replace(/^@/, '') ||
    null
  const email = cloud?.email || activeSaved?.email || null
  const avatar = activeSaved?.avatar

  const isDirty = useMemo(() => isProfileCardDraftDirty(draft, savedCard), [draft, savedCard])

  const hasContent =
    hasLocalProfileCardContent(savedCard) ||
    Boolean(
      draft.headline.trim() ||
      draft.bio.trim() ||
      parsedFocusAreas.length ||
      parsedWorkingStyle.length
    )

  const buildDraftSaveInput = (
    overrides: Partial<LocalProfileCardSaveInput> = {}
  ): LocalProfileCardSaveInput =>
    buildNormalizedCardSaveInput({
      displayName: savedCard?.displayName || fallbackName,
      headline: draft.headline,
      bio: draft.bio,
      focusAreas: parsedFocusAreas,
      workingStyle: parsedWorkingStyle,
      workingOnGroups: savedCard?.workingOnGroups,
      cardDesign: savedCard?.cardDesign ?? DEFAULT_PROFILE_CARD_DESIGN,
      cardIcon: savedCard?.cardIcon ?? null,
      builtBy: savedCard?.builtBy,
      sources: savedCard?.sources ?? [],
      ...overrides
    })

  const persistCard = async (
    nextInput: LocalProfileCardSaveInput,
    successMessage?: string
  ): Promise<void> => {
    if (typeof window.api?.profileCard?.saveLocalProfileCard !== 'function') {
      return
    }
    setIsSaving(true)
    try {
      const saved = await window.api.profileCard.saveLocalProfileCard(nextInput)
      applySavedCard(saved)
      setJustSaved(true)
      notifyLocalProfileCardChanged(saved)
      syncCloudProfileBio(cloud?.userId, saved.bio, saved)
      if (successMessage) {
        toast.success(successMessage)
      }
    } catch {
      toast.error(t('settings.profileCard.saveFailed', 'Could not save profile card.'))
    } finally {
      setIsSaving(false)
    }
  }

  const handleScan = async (): Promise<LocalAgentMarkdownSource[] | null> => {
    if (isScanning || typeof window.api?.profileCard?.scanLocalAgentMarkdown !== 'function') {
      return sources
    }
    setIsScanning(true)
    setScanError(null)
    try {
      const result = await window.api.profileCard.scanLocalAgentMarkdown()
      setSources(result.sources)
      setSelectedIds(new Set(result.sources.map((item) => item.id)))
      return result.sources
    } catch {
      setScanError(
        t(
          'settings.profileCard.scanFailed',
          'Could not scan local agent markdown files on this machine.'
        )
      )
      return null
    } finally {
      setIsScanning(false)
    }
  }

  const handleBuildWithAgent = async (): Promise<void> => {
    if (isBuilding || isSaving) {
      return
    }
    setScanError(null)
    setBuildError(null)

    let availableSources = sources
    let activeIds = [...selectedIds]
    if (availableSources === null) {
      availableSources = await handleScan()
      if (!availableSources || availableSources.length === 0) {
        return
      }
      activeIds = availableSources.map((item) => item.id)
    } else if (activeIds.length === 0) {
      return
    }

    if (typeof window.api?.profileCard?.buildWithAgent !== 'function') {
      const msg = t(
        'settings.profileCard.aiSynthesisUnavailable',
        'AI profile synthesis is unavailable in this environment.'
      )
      setBuildError(msg)
      toast.error(msg)
      return
    }

    setIsBuilding(true)
    try {
      const result = await window.api.profileCard.buildWithAgent(activeIds, {
        preserveLook: true,
        fallbackDisplayName: fallbackName
      })
      if (result.builtBy === 'failed' || !result.card) {
        const message =
          result.fallbackReason ||
          t(
            'settings.profileCard.aiSynthesisFailedToast',
            'AI profile synthesis failed. Check your provider status and try again.'
          )
        setBuildError(message)
        toast.error(message)
        return
      }
      applySavedCard(result.card)
      setLastAgentLabel(result.agentLabel ?? result.card.agentLabel ?? null)
      setJustSaved(true)
      notifyLocalProfileCardChanged(result.card)
      syncCloudProfileBio(cloud?.userId, result.card.bio, result.card)
      toast.success(
        result.agentLabel
          ? t(
              'settings.profileCard.builtWithProviderToast',
              'Profile topics built with {{provider}}',
              { provider: result.agentLabel }
            )
          : t('settings.profileCard.builtWithAgentToast', 'Profile details built with agent')
      )
    } catch {
      const message = t('settings.profileCard.buildFailed', 'Could not build profile details.')
      setBuildError(message)
      toast.error(message)
    } finally {
      setIsBuilding(false)
    }
  }

  const handleSaveManual = async (): Promise<void> => {
    if (isSaving || !isDirty) {
      return
    }
    await persistCard(
      buildDraftSaveInput({ builtBy: savedCard?.builtBy ?? 'manual' }),
      t('settings.profileCard.savedToast', 'Profile card saved')
    )
  }

  const handleReset = async (): Promise<void> => {
    if (isSaving || isBuilding) {
      return
    }
    setIsSaving(true)
    try {
      if (typeof window.api?.profileCard?.clearLocalProfileCard === 'function') {
        await window.api.profileCard.clearLocalProfileCard()
      }
      applySavedCard(null)
      setLastAgentLabel(null)
      setBuildError(null)
      setJustSaved(false)
      notifyLocalProfileCardChanged(null)
      toast.success(t('settings.profileCard.resetToast', 'Cleared imported profile card details'))
    } catch {
      toast.error(t('settings.profileCard.resetFailed', 'Could not reset profile card.'))
    } finally {
      setIsSaving(false)
    }
  }

  const updateDraftField = (key: keyof ProfileCardDraft, value: string): void => {
    setDraft((prev) => ({ ...prev, [key]: value }))
    setJustSaved(false)
  }

  return {
    cloud,
    avatar,
    displayName,
    publicHandle,
    email,
    savedCard,
    draft,
    parsedFocusAreas,
    parsedWorkingStyle,
    sources,
    selectedIds,
    isScanning,
    isBuilding,
    isSaving,
    justSaved,
    isDirty,
    hasContent,
    scanError,
    buildError,
    agentLabel: lastAgentLabel ?? savedCard?.agentLabel ?? undefined,
    updateDraftField,
    toggleSource: (id: string) => setSelectedIds((prev) => toggleStringSetItem(prev, id)),
    selectAllSources: () => setSelectedIds(new Set((sources ?? []).map((item) => item.id))),
    clearSelectedSources: () => setSelectedIds(new Set()),
    handleScan,
    handleBuildWithAgent,
    handleSaveManual,
    handleReset
  }
}
