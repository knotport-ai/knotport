import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Check, Copy, IdCard, Loader2, MessageSquare, UserRound, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { ContactDetailsHeader } from './ContactDetailsHeader'
import {
  ContactDetailsProfileCardTab,
  type ContactProfileLoadState
} from './ContactDetailsProfileCardTab'
import type { ContactView } from './people-view-model'
import type { People } from './use-people'

type ContactDetailsTab = 'details' | 'card'

const MAX_REMARK_LENGTH = 80
const MAX_NOTE_LENGTH = 400

type ContactDetailsCardProps = {
  people: People
  contact: ContactView
  now: number
  onClose: () => void
  onOpenChat: () => void
}

export function ContactDetailsCard(props: ContactDetailsCardProps): React.JSX.Element {
  return <ContactDetailsCardBody key={props.contact.id} {...props} />
}

function ContactDetailsCardBody({
  people,
  contact,
  now,
  onClose,
  onOpenChat
}: ContactDetailsCardProps): React.JSX.Element {
  const t = useTranslate()
  const idPrefix = useId()
  const remarkInputRef = useRef<HTMLInputElement>(null)
  const noteTextareaRef = useRef<HTMLTextAreaElement>(null)
  const remarkFocusedRef = useRef(false)
  const noteFocusedRef = useRef(false)
  const prevSavedRef = useRef({ remark: contact.remark ?? '', note: contact.note ?? '' })

  const [tab, setTab] = useState<ContactDetailsTab>('details')
  const [remarkDraft, setRemarkDraft] = useState(contact.remark ?? '')
  const [noteDraft, setNoteDraft] = useState(contact.note ?? '')
  const [savingNote, setSavingNote] = useState(false)
  const [savedNotice, setSavedNotice] = useState(false)
  const [copiedId, setCopiedId] = useState(false)
  const [profileState, setProfileState] = useState<ContactProfileLoadState>({ kind: 'idle' })

  const savedRemark = contact.remark ?? ''
  const savedNote = contact.note ?? ''
  const isDirty = remarkDraft.trim() !== savedRemark.trim() || noteDraft.trim() !== savedNote.trim()

  useEffect(() => {
    const nextRemark = contact.remark ?? ''
    const nextNote = contact.note ?? ''
    const prev = prevSavedRef.current
    prevSavedRef.current = { remark: nextRemark, note: nextNote }

    if (
      prev.remark !== nextRemark &&
      !remarkFocusedRef.current &&
      document.activeElement !== remarkInputRef.current
    ) {
      setRemarkDraft(nextRemark)
    }
    if (
      prev.note !== nextNote &&
      !noteFocusedRef.current &&
      document.activeElement !== noteTextareaRef.current
    ) {
      setNoteDraft(nextNote)
    }
  }, [contact.remark, contact.note])

  useEffect(() => {
    if (!savedNotice) {
      return
    }
    const timer = setTimeout(() => setSavedNotice(false), 1800)
    return () => clearTimeout(timer)
  }, [savedNotice])

  useEffect(() => {
    if (!copiedId) {
      return
    }
    const timer = setTimeout(() => setCopiedId(false), 1500)
    return () => clearTimeout(timer)
  }, [copiedId])

  const loadProfile = useCallback(async (): Promise<void> => {
    setProfileState({ kind: 'loading' })
    try {
      const profile = await people.actions.loadContactProfile(contact)
      setProfileState({ kind: 'loaded', profile })
    } catch (error) {
      const message =
        error instanceof Error && error.message
          ? error.message
          : t('people.details.cardLoadFailed', 'Can’t load profile card right now')
      setProfileState({ kind: 'error', message })
    }
  }, [contact, people.actions, t])

  useEffect(() => {
    if (tab === 'card' && profileState.kind === 'idle') {
      void loadProfile()
    }
  }, [tab, profileState.kind, loadProfile])

  const commitNote = useCallback(
    async (nextRemark = remarkDraft, nextNote = noteDraft): Promise<void> => {
      const cleanRemark = nextRemark.trim()
      const cleanNote = nextNote.trim()
      if (cleanRemark === savedRemark.trim() && cleanNote === savedNote.trim()) {
        return
      }
      setSavingNote(true)
      try {
        await people.actions.setContactNote(contact, { remark: cleanRemark, note: cleanNote })
        setSavedNotice(true)
      } catch {
        toast.error(t('people.card.saveFailed', 'Could not save.'))
      }
      setSavingNote(false)
    },
    [contact, noteDraft, people.actions, remarkDraft, savedNote, savedRemark, t]
  )

  const agents = people.activity.agentAccess.get(contact.id)
  const savingAgents = agents?.state.kind === 'pending'
  const agentsChecked = savingAgents ? agents.on : contact.agentsAllowed

  const cardPerm = people.activity.cardAccess.get(contact.id)
  const savingCardPerm = cardPerm?.state.kind === 'pending'
  const cardChecked = savingCardPerm ? cardPerm.on : (contact.cardAllowed ?? true)

  const permissionError =
    agents?.state.kind === 'failed'
      ? agents.state.message
      : cardPerm?.state.kind === 'failed'
        ? cardPerm.state.message
        : null

  const handleCopyId = (): void => {
    if (!contact.handle) {
      return
    }
    void window.api?.ui?.writeClipboardText(contact.handle)
    setCopiedId(true)
  }

  return (
    <div
      data-contact-details-card={contact.id}
      className="flex flex-col text-popover-foreground select-none"
    >
      <ContactDetailsHeader
        contact={contact}
        now={now}
        copiedId={copiedId}
        onCopyId={handleCopyId}
        onClose={onClose}
      />

      <div className="px-3 pb-2.5">
        <div
          role="tablist"
          aria-label={t('people.details.tabsLabel', 'Contact views')}
          className="grid grid-cols-2 gap-0.5 rounded-lg bg-modal-tonal-surface p-0.5"
        >
          {(
            [
              ['details', UserRound, t('people.details.tabDetails', 'Details')],
              ['card', IdCard, t('people.details.tabProfileCard', 'Profile card')]
            ] as const
          ).map(([tabKey, Icon, label]) => (
            <button
              key={tabKey}
              type="button"
              role="tab"
              aria-selected={tab === tabKey}
              data-contact-details-tab={tabKey}
              onClick={() => setTab(tabKey)}
              className={cn(
                'flex h-6.5 cursor-pointer items-center justify-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors',
                tab === tabKey
                  ? 'bg-modal-tonal-surface-active text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              <Icon className="size-3" aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="scrollbar-sleek max-h-[min(360px,calc(100vh-190px))] overflow-y-auto">
        {tab === 'details' ? (
          <div>
            <div data-contact-notes-form="" className="space-y-2.5 px-3.5 pb-3">
              <div className="space-y-1">
                <div
                  data-contact-remark-header=""
                  className="flex h-5 items-center justify-between gap-2"
                >
                  <label
                    htmlFor={`${idPrefix}-remark`}
                    className="text-2xs font-semibold leading-4 text-muted-foreground"
                  >
                    {t('people.details.remarkLabel', 'Remark')}
                  </label>
                  <div className="flex h-5 items-center">
                    {savingNote ? (
                      <span className="inline-flex items-center gap-1 text-2xs leading-4 text-muted-foreground">
                        <Loader2 className="size-2.5 animate-spin" aria-hidden="true" />
                        {t('people.details.saving', 'Saving…')}
                      </span>
                    ) : isDirty ? (
                      <Button
                        type="button"
                        size="xs-compact"
                        data-contact-note-save=""
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => void commitNote()}
                      >
                        {t('people.details.save', 'Save')}
                      </Button>
                    ) : savedNotice ? (
                      <span
                        role="status"
                        className="inline-flex items-center gap-1 text-2xs leading-4 text-muted-foreground"
                      >
                        <Check className="size-2.5" aria-hidden="true" />
                        {t('people.details.saved', 'Saved')}
                      </span>
                    ) : null}
                  </div>
                </div>
                <div className="relative" data-contact-remark-field="">
                  <Input
                    ref={remarkInputRef}
                    id={`${idPrefix}-remark`}
                    data-contact-remark-input=""
                    value={remarkDraft}
                    maxLength={MAX_REMARK_LENGTH}
                    adornment="trailing"
                    placeholder={t('people.details.remarkPlaceholder', 'Add a remark or alias…')}
                    onFocus={() => {
                      remarkFocusedRef.current = true
                    }}
                    onChange={(event) => {
                      setSavedNotice(false)
                      setRemarkDraft(event.currentTarget.value)
                    }}
                    onBlur={() => {
                      remarkFocusedRef.current = false
                      void commitNote()
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                        event.preventDefault()
                        void commitNote()
                      }
                    }}
                    className="h-7"
                  />
                  {remarkDraft ? (
                    <Button
                      type="button"
                      variant="ghost-muted"
                      size="icon-xs"
                      aria-label={t('people.details.clearRemark', 'Clear remark')}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        setSavedNotice(false)
                        setRemarkDraft('')
                        void commitNote('', noteDraft)
                        remarkInputRef.current?.focus()
                      }}
                      className="absolute top-1/2 right-0.5 -translate-y-1/2"
                    >
                      <X className="size-3" />
                    </Button>
                  ) : null}
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor={`${idPrefix}-note`}
                  className="block h-4 text-2xs font-semibold leading-4 text-muted-foreground"
                >
                  {t('people.details.noteLabel', 'Note')}
                </label>
                <Textarea
                  ref={noteTextareaRef}
                  id={`${idPrefix}-note`}
                  data-contact-note-input=""
                  rows={3}
                  value={noteDraft}
                  maxLength={MAX_NOTE_LENGTH}
                  placeholder={t(
                    'people.details.notePlaceholder',
                    'Private note only you can see…'
                  )}
                  onFocus={() => {
                    noteFocusedRef.current = true
                  }}
                  onChange={(event) => {
                    setSavedNotice(false)
                    setNoteDraft(event.currentTarget.value)
                  }}
                  onBlur={() => {
                    noteFocusedRef.current = false
                    void commitNote()
                  }}
                  onKeyDown={(event) => {
                    const mod = navigator.userAgent.includes('Mac') ? event.metaKey : event.ctrlKey
                    if (event.key === 'Enter' && mod && !event.nativeEvent.isComposing) {
                      event.preventDefault()
                      void commitNote()
                    }
                  }}
                  className="h-20 min-h-20 resize-none"
                />
              </div>
            </div>

            <div className="space-y-2 border-t border-menu-separator px-3.5 py-2.5">
              <label className="flex cursor-pointer items-center justify-between gap-3">
                <span className="text-xs text-foreground">
                  {t('people.card.useMyAgents', 'Use my agents')}
                </span>
                <Switch
                  size="compact"
                  checked={agentsChecked}
                  disabled={savingAgents}
                  pending={savingAgents ? 'saving' : undefined}
                  aria-label={t('people.card.useMyAgents', 'Use my agents')}
                  onCheckedChange={(on) => people.actions.setUseMyAgents(contact, on)}
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-3">
                <span className="text-xs text-foreground">
                  {t('people.card.seeMyCard', 'See my card')}
                </span>
                <Switch
                  size="compact"
                  checked={cardChecked}
                  disabled={savingCardPerm}
                  pending={savingCardPerm ? 'saving' : undefined}
                  aria-label={t('people.card.seeMyCard', 'See my card')}
                  onCheckedChange={(on) => people.actions.setSeeMyCard(contact, on)}
                />
              </label>

              {permissionError ? (
                <p role="status" className="text-2xs text-destructive">
                  {permissionError}
                </p>
              ) : null}
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-menu-separator px-3 py-2">
              <Button
                type="button"
                variant="secondary"
                size="xs"
                onClick={() => {
                  onOpenChat()
                  onClose()
                }}
              >
                <MessageSquare className="size-3" />
                {t('people.details.message', 'Message')}
              </Button>
              {contact.handle ? (
                <Button type="button" variant="ghost" size="xs" onClick={handleCopyId}>
                  {copiedId ? <Check className="size-3" /> : <Copy className="size-3" />}
                  {copiedId
                    ? t('people.details.copied', 'Copied')
                    : t('people.details.copyIdShort', 'Copy ID')}
                </Button>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="px-3.5 pb-3.5">
            <ContactDetailsProfileCardTab
              contact={contact}
              state={profileState}
              onRetry={() => void loadProfile()}
            />
          </div>
        )}
      </div>
    </div>
  )
}
