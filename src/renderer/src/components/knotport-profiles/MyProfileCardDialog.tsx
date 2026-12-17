import { useEffect, useState } from 'react'
import { Link2, Loader2, Pencil, RefreshCw, X } from 'lucide-react'
import { toast } from 'sonner'
import { copyAccountInviteLink } from '@/components/app-rail/account-invite-link'
import { usePeople } from '@/components/people/use-people'
import {
  notifyLocalProfileCardChanged,
  subscribeLocalProfileCardChanged,
  syncCloudProfileBio
} from '@/components/settings/accounts/knotport/local-profile-card-sync'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type { PeopleAccountProfile } from '../../../../shared/conversations/people'
import type { LocalProfileCard } from '../../../../shared/knotport-profiles/local-profile-card'
import { useEffectiveSavedAccounts } from './AccountAvatar'
import { EditorialProfileDossier } from './EditorialProfileDossier'

export function MyProfileCardDialog({
  open,
  onOpenChange,
  onEditProfile,
  returnFocusTo
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onEditProfile: () => void
  onOpenProfileCardSettings?: () => void
  returnFocusTo?: () => HTMLElement | null
}): React.JSX.Element {
  const t = useTranslate()
  const cloud = useAppStore((s) => s.knotportProfileAuthStatus?.cloud)
  const savedAccounts = useEffectiveSavedAccounts()
  const activeSaved = savedAccounts.find((entry) => entry.isActive) ?? null
  const { snapshot: peopleSnapshot } = usePeople()
  const readyPeople = peopleSnapshot.kind === 'ready' ? peopleSnapshot : null
  const [profile, setProfile] = useState<PeopleAccountProfile | null>(null)
  const [localCard, setLocalCard] = useState<LocalProfileCard | null>(null)
  const [isSyncing, setIsSyncing] = useState(false)

  useEffect(() => {
    if (!open) {
      return
    }
    let cancelled = false
    if (cloud?.userId && typeof window.api?.people?.accountProfile === 'function') {
      void window.api.people
        .accountProfile()
        .then((result) => {
          if (!cancelled && result.ok) {
            setProfile(result.value)
          }
        })
        .catch(() => undefined)
    }
    if (typeof window.api?.profileCard?.getLocalProfileCard === 'function') {
      void window.api.profileCard
        .getLocalProfileCard()
        .then((card) => {
          if (!cancelled) {
            setLocalCard(card)
          }
        })
        .catch(() => undefined)
    }
    const unsubscribe = subscribeLocalProfileCardChanged((card) => {
      if (!cancelled) {
        setLocalCard(card)
      }
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [open, cloud?.userId])

  const displayName =
    localCard?.displayName?.trim() ||
    profile?.displayName?.trim() ||
    cloud?.displayName?.trim() ||
    activeSaved?.displayName?.trim() ||
    profile?.primaryEmail ||
    cloud?.email ||
    t('auto.components.settings.knotportAccount.account', 'Knotport account')
  const publicHandle =
    profile?.knotportId?.trim().replace(/^@/, '') ||
    activeSaved?.knotportId?.trim().replace(/^@/, '') ||
    readyPeople?.myHandle?.replace(/^@/, '') ||
    profile?.accountNumber ||
    null
  const inviteIdentifier = publicHandle || cloud?.userId || null
  const avatar = profile?.avatar ?? activeSaved?.avatar
  const headline = localCard?.headline?.trim() || null
  const bio = localCard?.bio?.trim() || profile?.about?.trim() || null
  const focusAreas = localCard?.focusAreas ?? []
  const workingStyle = localCard?.workingStyle ?? []
  const workingOnGroups = localCard?.workingOnGroups ?? []
  const builtBy = localCard?.builtBy
  const website = profile?.website?.trim() || null
  const location = profile?.location?.trim() || null
  const timeZone = profile?.timeZone?.trim() || null

  const handleSync = async (): Promise<void> => {
    if (isSyncing) {
      return
    }
    const profileCardApi = window.api?.profileCard
    if (
      typeof profileCardApi?.scanLocalAgentMarkdown !== 'function' ||
      typeof profileCardApi?.buildWithAgent !== 'function'
    ) {
      return
    }
    setIsSyncing(true)
    try {
      const scanned = await profileCardApi.scanLocalAgentMarkdown()
      if (scanned.sources.length === 0) {
        toast.info(
          t('settings.profileCard.noSourcesFoundShort', 'No local agent .md files found to sync.')
        )
        return
      }
      const sourceIds = scanned.sources.map((item) => item.id)
      const fallbackName =
        profile?.displayName?.trim() ||
        cloud?.displayName?.trim() ||
        activeSaved?.displayName?.trim() ||
        ''

      const result = await profileCardApi.buildWithAgent(sourceIds, {
        preserveLook: true,
        fallbackDisplayName: fallbackName
      })
      if (result.builtBy === 'failed' || !result.card) {
        toast.error(
          result.fallbackReason ||
            t(
              'settings.profileCard.aiSynthesisFailedToast',
              'AI profile synthesis failed. Check your provider status and try again.'
            )
        )
        return
      }
      setLocalCard(result.card)
      notifyLocalProfileCardChanged(result.card)
      syncCloudProfileBio(cloud?.userId, result.card.bio, result.card)
      toast.success(
        result.agentLabel
          ? t(
              'settings.profileCard.builtWithProviderToast',
              'Profile topics built with {{provider}}',
              {
                provider: result.agentLabel
              }
            )
          : t('settings.profileCard.builtWithAgentToast', 'Profile details built with agent')
      )
    } catch {
      toast.error(t('settings.profileCard.buildFailed', 'Could not build profile details.'))
    } finally {
      setIsSyncing(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        surface="opaque-panel"
        scrollable
        showCloseButton={false}
        className="max-w-[min(600px,calc(100vw-2rem))] sm:max-w-[600px]"
        data-my-profile-card-dialog=""
        onCloseAutoFocus={
          returnFocusTo
            ? (event) => {
                event.preventDefault()
                const active = document.activeElement
                if (
                  active instanceof HTMLElement &&
                  active !== document.body &&
                  active.isConnected
                ) {
                  return
                }
                returnFocusTo()?.focus({ preventScroll: true })
              }
            : undefined
        }
      >
        <DialogTitle className="sr-only">{t('appRail.myCard', 'My Card')}</DialogTitle>
        <DialogDescription className="sr-only">
          {t(
            'settings.knotportAccount.profileDescription',
            'How you appear to contacts and teammates on Knotport.'
          )}
        </DialogDescription>

        <EditorialProfileDossier
          displayName={displayName}
          publicHandle={publicHandle}
          avatar={avatar}
          avatarFallbackSeed={cloud?.userId}
          headline={headline}
          bio={bio}
          focusAreas={focusAreas}
          workingStyle={workingStyle}
          workingOnGroups={workingOnGroups}
          builtBy={builtBy}
          showPrivateEvidence={false}
          isBuilding={isSyncing}
          location={location}
          timeZone={timeZone}
          website={website}
          onSyncNow={() => void handleSync()}
          headerActions={
            <>
              <Button
                type="button"
                variant="ghost"
                size="toolbar"
                disabled={!inviteIdentifier}
                onClick={() => void copyAccountInviteLink(inviteIdentifier, t)}
              >
                <Link2 className="size-3.5" />
                {t('settings.profileCard.inviteShortButton', 'Invite')}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="toolbar"
                data-sync-profile-card=""
                disabled={isSyncing}
                onClick={() => void handleSync()}
              >
                {isSyncing ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="size-3.5" />
                )}
                {t('settings.profileCard.syncShortButton', 'Sync')}
              </Button>
              <Button type="button" variant="secondary" size="toolbar" onClick={onEditProfile}>
                <Pencil className="size-3.5" />
                {t('settings.profileCard.editShortButton', 'Edit')}
              </Button>
              <DialogClose asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-toolbar"
                  aria-label={t('auto.components.ui.dialog.f26c4baeda', 'Close')}
                >
                  <X className="size-3.5" />
                </Button>
              </DialogClose>
            </>
          }
        />
      </DialogContent>
    </Dialog>
  )
}
