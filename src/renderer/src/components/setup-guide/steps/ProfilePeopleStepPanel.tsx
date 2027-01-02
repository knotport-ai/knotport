import React, { useEffect, useState } from 'react'
import { FileText, IdCard, Link2, Lock, Settings2 } from 'lucide-react'
import { toast } from 'sonner'
import { copyNewPersonalInvite } from '@/components/invites/copy-invite-link'
import { invitesOffered } from '@/components/invites/invites-offered'
import { MyProfileCardDialog } from '@/components/knotport-profiles/MyProfileCardDialog'
import { usePeople } from '@/components/people/use-people'
import { subscribeLocalProfileCardChanged } from '@/components/settings/accounts/knotport/local-profile-card-sync'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import {
  hasLocalProfileCardContent,
  type LocalProfileCard
} from '../../../../../shared/knotport-profiles/local-profile-card'

export function ProfilePeopleStepPanel(): React.JSX.Element {
  const t = useTranslate()
  const closeModal = useAppStore((s) => s.closeModal)
  const openSettingsTarget = useAppStore((s) => s.openSettingsTarget)
  const openSettingsPage = useAppStore((s) => s.openSettingsPage)
  const cloud = useAppStore((s) => s.knotportProfileAuthStatus?.cloud)
  const { snapshot: peopleSnapshot } = usePeople()
  const readyPeople =
    peopleSnapshot.kind === 'ready' && peopleSnapshot.accountId === cloud?.userId
      ? peopleSnapshot
      : null
  const [localCard, setLocalCard] = useState<LocalProfileCard | null>(null)
  const [myCardOpen, setMyCardOpen] = useState(false)
  const [copying, setCopying] = useState(false)

  useEffect(() => {
    let cancelled = false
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
  }, [])

  const hasCard = hasLocalProfileCardContent(localCard)
  const contactsCount = readyPeople?.contacts.length ?? 0

  const copyInvite = async (): Promise<void> => {
    setCopying(true)
    const error = await copyNewPersonalInvite()
    setCopying(false)
    if (error) {
      toast.error(error)
    }
  }

  const openProfileCardSettings = (): void => {
    closeModal()
    openSettingsTarget({
      pane: 'knotport-account',
      repoId: null,
      sectionId: 'knotport-account-profile-card'
    })
    openSettingsPage()
  }

  return (
    <div className="max-w-3xl space-y-5">
      <div className="divide-y divide-settings-divider rounded-settings-group border border-border bg-settings-surface">
        <div className="flex items-start gap-3 px-3 py-[9px]">
          <FileText className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 space-y-0.5">
            <div className="text-[13px] font-medium text-foreground">
              {t('quickTips.profilePeople.scanTitle', 'Profile Card from local agent files')}
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t(
                'quickTips.profilePeople.scanDescription',
                'Scan AGENTS.md, CLAUDE.md, SOUL.md, and MEMORY.md to populate your headline, bio, and working style with secrets stripped automatically.'
              )}
            </p>
          </div>
        </div>
        <div className="flex items-start gap-3 px-3 py-[9px]">
          <Link2 className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 space-y-0.5">
            <div className="text-[13px] font-medium text-foreground">
              {t('quickTips.profilePeople.inviteTitle', 'Share your Invite link & add People')}
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t(
                'quickTips.profilePeople.inviteDescription',
                'Send your invite link or look up teammates by handle to connect and see their Profile Card.'
              )}
            </p>
          </div>
        </div>
        <div className="flex items-start gap-3 px-3 py-[9px]">
          <Lock className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 space-y-0.5">
            <div className="text-[13px] font-medium text-foreground">
              {t('quickTips.profilePeople.privateTitle', '1:1 DMs with optional Private mode')}
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t(
                'quickTips.profilePeople.privateDescription',
                'Start direct chats with teammates and enable zero-server-storage Private mode when conversations should stay strictly local.'
              )}
            </p>
          </div>
        </div>
      </div>

      {(hasCard || contactsCount > 0) && (
        <div className="flex flex-wrap items-center gap-2 text-2xs text-muted-foreground">
          {hasCard ? (
            <span className="rounded-full border border-border bg-muted/50 px-2 py-0.5 font-medium text-foreground">
              {t('quickTips.profilePeople.cardReady', 'Profile Card ready')}
            </span>
          ) : null}
          {contactsCount > 0 ? (
            <span className="rounded-full border border-border bg-muted/50 px-2 py-0.5 font-medium text-foreground tabular-nums">
              {contactsCount === 1
                ? t('quickTips.profilePeople.onePerson', '1 contact added')
                : t('quickTips.profilePeople.manyPeople', '{{count}} contacts added', {
                    count: contactsCount
                  })}
            </span>
          ) : null}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" onClick={openProfileCardSettings}>
          <Settings2 className="size-3.5" />
          {t('quickTips.profilePeople.openSettings', 'Open Profile Card settings')}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => setMyCardOpen(true)}>
          <IdCard className="size-3.5" />
          {t('appRail.myCard', 'My Card')}
        </Button>
        {cloud?.userId && invitesOffered() ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            busy={copying}
            onClick={() => void copyInvite()}
          >
            <Link2 className="size-3.5" />
            {t('quickTips.profilePeople.copyInvite', 'Copy invite link')}
          </Button>
        ) : null}
      </div>

      {myCardOpen ? (
        <MyProfileCardDialog
          open={myCardOpen}
          onOpenChange={setMyCardOpen}
          onEditProfile={openProfileCardSettings}
          onOpenProfileCardSettings={openProfileCardSettings}
        />
      ) : null}
    </div>
  )
}
