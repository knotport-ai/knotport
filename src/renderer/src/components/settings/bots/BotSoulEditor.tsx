import { useRef, useState } from 'react'
import { Check, ExternalLink, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { NoticeSlot } from '@/components/ui/notice-slot'
import { SwapLabel } from '@/components/ui/swap-label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useBotSettingsLeaveGuard } from '@/components/bots/settings-view/bot-settings-leave-guard'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { BotFileChangedNotice } from './BotFileChangedNotice'
import { BotSoulPreview } from './BotSoulPreview'
import type { BotHomeFile } from './use-bot-home-file'
import { useSaveOnClose } from './use-save-on-close'

const SOUL_FILE = 'SOUL.md'

/** SOUL.md editorial document card: Read preview by default, Edit saves on blur and close. */
export function BotSoulEditor({
  file,
  label,
  onOpenAsFile,
  defaultMode
}: {
  file: BotHomeFile & { disk: string }
  label: string
  onOpenAsFile?: () => void
  defaultMode?: 'read' | 'edit'
}): React.JSX.Element {
  const t = useTranslate()
  // `base` is the disk text the draft started from; disk moving away from it is someone else's write.
  const [base, setBase] = useState(file.disk)
  const [draft, setDraft] = useState(file.disk)
  // The text being written, whose arrival on disk is ours, not someone else's.
  const [saving, setSaving] = useState<string | null>(null)
  const [mode, setMode] = useState<'read' | 'edit'>(
    defaultMode ?? (file.disk.trim() ? 'read' : 'edit')
  )
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const dirty = draft !== base
  const diskMoved = file.disk !== base && file.disk !== saving
  if (diskMoved && !dirty) {
    setBase(file.disk)
    setDraft(file.disk)
  }
  const changedOnDisk = diskMoved && dirty
  const effectiveMode = changedOnDisk ? 'edit' : mode

  // A save made while another is in flight builds on that one's text, and is needed only if the draft differs from it.
  const over = saving ?? base
  const unsaved = draft !== over
  const save = async (next: string, expected: string): Promise<void> => {
    setSaving(next)
    if ((await file.write(next, expected)) === 'saved') {
      setBase(next)
    }
    setSaving((current) => (current === next ? null : current))
  }
  useSaveOnClose(unsaved && !changedOnDisk ? () => void file.write(draft, over) : null)
  const takeTheirs = (): void => {
    setBase(file.disk)
    setDraft(file.disk)
  }

  const enterEdit = (): void => {
    setMode('edit')
    requestAnimationFrame(() => textareaRef.current?.focus())
  }
  const enterRead = (): void => {
    if (unsaved && !changedOnDisk) {
      void save(draft, over)
    }
    setMode('read')
  }

  // Leaving would drop the draft "Keep mine" could keep, so Back and Escape ask first; dismissing stays.
  const confirm = useConfirmationDialog()
  useBotSettingsLeaveGuard(
    changedOnDisk
      ? async () => {
          let theirs = false
          const mine = await confirm({
            title: t('settings.bots.fileChangedOnDisk', '{{file}} changed on disk.', {
              file: SOUL_FILE
            }),
            description: t(
              'bots.settingsView.soulLeaveDescription',
              'Keep your edit or use the file as it is now before you leave.'
            ),
            confirmLabel: t('settings.bots.keepMine', 'Keep mine'),
            cancelLabel: t('settings.bots.useTheirs', 'Use theirs'),
            onCancelClicked: () => {
              theirs = true
            }
          })
          if (mine) {
            return (await file.write(draft, file.disk)) === 'saved'
          }
          if (theirs) {
            takeTheirs()
          }
          return theirs
        }
      : null
  )

  const lines = draft ? draft.split('\n').length : 0
  const words = draft.trim() ? draft.trim().split(/\s+/).length : 0
  const openAsFileLabel = t('bots.settingsView.openAsFile', 'Open as file')

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <NoticeSlot open={changedOnDisk} className="shrink-0">
        {changedOnDisk ? (
          <div className="pb-2.5">
            <BotFileChangedNotice
              fileName={SOUL_FILE}
              actions={
                <>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={saving !== null}
                    onClick={takeTheirs}
                  >
                    {t('settings.bots.useTheirs', 'Use theirs')}
                  </Button>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    disabled={saving !== null}
                    onClick={() => void save(draft, file.disk)}
                  >
                    {t('settings.bots.keepMine', 'Keep mine')}
                  </Button>
                </>
              }
            />
          </div>
        ) : null}
      </NoticeSlot>

      <Tabs
        value={effectiveMode}
        // Read saves and Edit takes the caret, so arrows only move between them; a click, Enter or Space picks.
        activationMode="manual"
        className="min-h-[360px] flex-1"
      >
        <div
          className={cn(
            'flex min-h-0 flex-1 flex-col overflow-hidden rounded-[10px] transition-colors',
            effectiveMode === 'edit'
              ? 'border border-border bg-background focus-within:border-ring'
              : // The pixel keeps everything where the edit border puts it.
                'bg-foreground/[0.035] p-px'
          )}
        >
          <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border/60 px-3">
            <div className="flex min-w-0 items-center gap-2">
              <code className="truncate font-mono text-xs text-foreground/85">{SOUL_FILE}</code>
              {/* The three states share one slot, so the file name beside it is never cut at another place. */}
              <div className="flex shrink-0 text-2xs text-muted-foreground">
                <SwapLabel
                  active={saving !== null ? 'saving' : dirty ? 'unsaved' : 'saved'}
                  options={{
                    saving: (
                      <span className="inline-flex items-center gap-1">
                        <Loader2 className={cn('size-3', saving !== null && 'animate-spin')} />
                        {t('settings.bots.saving', 'Saving…')}
                      </span>
                    ),
                    unsaved: t('settings.bots.unsaved', 'Unsaved'),
                    saved: (
                      <span className="inline-flex items-center gap-1">
                        <Check className="size-3" />
                        {t('settings.bots.saved', 'Saved')}
                      </span>
                    )
                  }}
                />
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <TabsList
                variant="tonal"
                size="segmented"
                aria-label={t('settings.bots.soulView', 'Soul view')}
              >
                {/* On click, not press: leaving the text saves it first, and Edit pressed again returns the caret. */}
                <TabsTrigger value="read" disabled={changedOnDisk} onClick={enterRead}>
                  {t('settings.bots.soulRead', 'Read')}
                </TabsTrigger>
                <TabsTrigger value="edit" onClick={enterEdit}>
                  {t('settings.bots.soulEdit', 'Edit')}
                </TabsTrigger>
              </TabsList>

              {onOpenAsFile ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="muted-field-icon"
                      size="icon-xs"
                      aria-label={openAsFileLabel}
                      onClick={onOpenAsFile}
                    >
                      <ExternalLink className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="top" sideOffset={4}>
                    {openAsFileLabel}
                  </TooltipContent>
                </Tooltip>
              ) : null}
            </div>
          </div>

          <TabsContent value="read" asChild>
            <div
              className="scrollbar-sleek min-h-0 overflow-y-auto px-4 py-4"
              onDoubleClick={enterEdit}
            >
              <BotSoulPreview content={draft} />
            </div>
          </TabsContent>
          {/* The text itself is the Tab stop. */}
          <TabsContent value="edit" tabIndex={-1} asChild>
            <div className="flex min-h-0 px-4 py-3.5">
              <Textarea
                ref={textareaRef}
                variant="composite"
                aria-label={label}
                value={draft}
                rows={12}
                className="min-h-0 flex-1"
                onFocus={() => void file.refresh()}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && !event.nativeEvent.isComposing && !changedOnDisk) {
                    event.stopPropagation()
                    enterRead()
                  }
                }}
                onBlur={() => {
                  if (unsaved && !changedOnDisk) {
                    void save(draft, over)
                  }
                }}
              />
            </div>
          </TabsContent>

          <div className="flex h-8 shrink-0 items-center justify-between border-t border-border/60 px-3 text-2xs text-muted-foreground">
            <span className="tabular-nums">
              {t('settings.bots.soulStats', '{{lines}} lines · {{words}} words', { lines, words })}
            </span>
            {effectiveMode === 'read' ? (
              <span>{t('settings.bots.soulDoubleClickHint', 'Double-click to edit')}</span>
            ) : null}
          </div>
        </div>
      </Tabs>
    </div>
  )
}
