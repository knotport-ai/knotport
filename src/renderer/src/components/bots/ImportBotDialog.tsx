// Import from another app: pick a bot OpenClaw, Hermes or OpenBot keeps on this computer, or an export the
// old bot made, and create the Knotport bot whose first turn brings it over. One row: picture and name.
import React, { useState } from 'react'
import { toast } from 'sonner'
import { useManageHostsSettingsAction } from '@/components/new-workspace/type-ahead/manage-settings-navigation'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/Skeleton'
import { describeLoadFailure } from '@/lib/errors/describe-load-failure'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useTranslate } from '@/i18n/use-translate'
import { createBot, openBotHomeTab, readHostBots } from '@/lib/bot-catalog'
import { BOT_NAME_MAX_LENGTH, type Bot } from '../../../../shared/bot-types'
import { sliceAtCodeUnitLimit } from '../../../../shared/text/surrogate-safe-text-slice'
import {
  BOT_IMPORT_APP_LABELS,
  botNameFromExportFolder,
  type BotImportCandidate,
  type BotImportSource
} from '../../../../shared/bots/bot-import'
import { BotAvatar } from './BotAvatar'
import { botErrorMessage } from './bot-presentation'
import { BotNameSuggestion, takeSuggestionOnTab } from './BotNameSuggestion'
import { BotRunsOnPicker } from './BotRunsOnPicker'
import { openCreatedBot } from './bot-create-open'
import { useBotImportSources } from './bot-import-sources'
import {
  exportImportPaths,
  ImportBotExportFields,
  type ImportBotExport
} from './ImportBotExportFields'
import { importPickKey, ImportBotSourceTitle } from './ImportBotSourceTitle'
import { NewBotHero } from './NewBotHero'
import { SOFT_PICKERS_CLASS } from './new-bot-bare-fields'
import { useBotAgentMenu } from './use-bot-agent-choices'
import { useBotCreateHost } from './bot-create-hosts'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { useBotAgentSetup } from './use-bot-agent-setup'
import { useNewBotPicture } from './use-new-bot-picture'
import { useAvatarStudio } from './avatar-studio/use-avatar-studio'
import { useBotAvatarIntakeState } from './use-bot-avatar-intake'

export type ImportPick = { source: BotImportSource; bot: BotImportCandidate }

const NO_EXPORT: ImportBotExport = { folder: null, files: [], reply: '' }

export function ImportBotDialog({
  open,
  onOpenChange,
  onCreated
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated?: (bot: Bot) => void
}): React.JSX.Element {
  const t = useTranslate()
  const hostChoice = useBotCreateHost(open)
  const { hostId, blocked } = hostChoice.host
  const read = useBotImportSources(open, hostId)
  const [picked, setPicked] = useState<ImportPick | null>(null)
  // With bots found, the owner can still bring over an export instead.
  const [fromExport, setFromExport] = useState(false)
  const [exported, setExported] = useState<ImportBotExport>(NO_EXPORT)
  // Follows the picked bot until the owner types one.
  const [typedName, setTypedName] = useState<string | null>(null)
  const menu = useBotAgentMenu(hostId, open, undefined, false, false)
  const { choices } = menu
  const agentSetup = useBotAgentSetup(menu, hostId)
  const picture = useNewBotPicture()
  const [creating, setCreating] = useState(false)
  const studio = useAvatarStudio(picture.onLook, creating)
  // None while Create runs.
  const intake = useBotAvatarIntakeState({
    onPicture: picture.onUpload,
    undoable: false,
    disabled: creating
  })

  const picks =
    read.status === 'ready'
      ? read.sources.flatMap((source) => source.bots.map((bot) => ({ source, bot })))
      : []
  // With nothing found there is nothing to pick: straight to asking the old bot.
  const nothingFound = read.status !== 'loading' && picks.length === 0
  const exporting = nothingFound || fromExport
  // A pick from another computer's list, before the host changed, gives way to this one's first.
  const pick = exporting
    ? null
    : (picks.find((entry) => picked && importPickKey(entry) === importPickKey(picked)) ??
      picks[0] ??
      null)
  const exportPaths = exportImportPaths(exported)
  // A bot imported before starts unnamed: Update it, or name a new bot to make another.
  const name = typedName ?? (pick && !pick.bot.importedAs ? pick.bot.name : '')
  const trimmedName = name.trim()
  const again = pick?.bot.importedAs && !trimmedName ? pick.bot.importedAs : null
  const existing = again
    ? (readHostBots(hostId).find((bot) => bot.id === again.botId) ?? null)
    : null
  const exportName =
    exporting && typedName === null && exportPaths
      ? botNameFromExportFolder(exportPaths.path)
      : null
  const suggestion = exportName && sliceAtCodeUnitLimit(exportName, BOT_NAME_MAX_LENGTH)

  // The export's folder is picked on this computer, which a server can't read.
  const notOnServer =
    exporting && hostId !== LOCAL_EXECUTION_HOST_ID
      ? t(
          'bots.import.exportNotOnServer',
          'Export folders on this computer can’t go to {{host}} yet. Copy the folder to {{host}}, or create the bot here.',
          { host: hostChoice.host.label }
        )
      : null
  const ready =
    !notOnServer && Boolean(trimmedName) && (exporting ? exportPaths !== null : pick !== null)
  // Enter and the Create button share this, so neither creates before the agents are known.
  const canCreate =
    ready &&
    !creating &&
    !intake.reading &&
    studio.status.kind !== 'drawing' &&
    !blocked &&
    choices.length > 0

  const close = (): void => {
    setPicked(null)
    setFromExport(false)
    setExported(NO_EXPORT)
    setTypedName(null)
    intake.dismiss()
    picture.reset()
    studio.reset()
    agentSetup.reset()
    hostChoice.reset()
    onOpenChange(false)
  }

  const handleManageHosts = useManageHostsSettingsAction(
    (typedName !== null && typedName.trim().length > 0) ||
      exportPaths !== null ||
      picked !== null ||
      exported.reply.trim().length > 0 ||
      picture.dirty ||
      agentSetup.dirty,
    close
  )

  const create = async (): Promise<void> => {
    const importFrom = exporting
      ? exportPaths && {
          app: 'export' as const,
          path: exportPaths.path,
          ...(exportPaths.files.length ? { files: exportPaths.files } : {}),
          name: trimmedName,
          ...(exported.reply.trim() ? { reply: exported.reply } : {})
        }
      : pick && {
          app: pick.source.app,
          path: pick.bot.absolutePath,
          agent: pick.bot.agent,
          name: pick.bot.name
        }
    if (!canCreate || !importFrom) {
      return
    }
    setCreating(true)
    try {
      // The bot exists once this resolves, whatever opening it does.
      const bot = await createBot(hostId, {
        name: trimmedName,
        ...agentSetup.setup,
        importFrom
      }).then(picture.save)
      const opened = await openCreatedBot(bot)
      close()
      if (opened) {
        onCreated?.(bot)
      }
    } catch (error) {
      toast.error(botErrorMessage(error))
    } finally {
      setCreating(false)
    }
  }

  // The bot an earlier import made gets the new things, instead of a second bot.
  const update = async (): Promise<void> => {
    if (!existing || !pick) {
      return
    }
    close()
    await openBotHomeTab(existing, {
      draft: t('bots.import.updateDraft', 'Bring over anything new from {{name}} in {{app}}.', {
        name: pick.bot.name,
        app: BOT_IMPORT_APP_LABELS[pick.source.app]
      })
    })
  }

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : !creating && close())}>
      <DialogContent size="confirm" surface="raised" steadyTop showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="min-w-0">
            <ImportBotSourceTitle
              picks={picks}
              picked={pick}
              onPick={(next) => {
                setPicked(next)
                setTypedName(null)
              }}
            />
          </DialogTitle>
          {exporting ? (
            <DialogDescription>
              {t(
                'bots.import.exportDescription',
                'Ask your old bot for a copy of itself, then give the copy to your new bot.'
              )}
            </DialogDescription>
          ) : (
            <DialogDescription className="sr-only">
              {t('bots.import.description', 'Your new bot reads the old one and sets itself up.')}
            </DialogDescription>
          )}
        </DialogHeader>
        <NewBotHero
          picture={picture}
          studio={studio}
          intake={intake}
          submitted
          disabled={creating}
          readOnly={
            existing ? <BotAvatar bot={existing} large className="size-21 shrink-0" /> : undefined
          }
        >
          <Input
            aria-label={t('bots.new.name', 'Name')}
            autoFocus
            autoComplete="off"
            spellCheck={false}
            value={name}
            maxLength={BOT_NAME_MAX_LENGTH}
            placeholder={
              again
                ? t('bots.import.nameAnother', 'Name a new bot')
                : t('bots.new.namePlaceholder', 'Name your bot')
            }
            onChange={(event) => setTypedName(event.target.value)}
            onKeyDown={(event) => {
              if (!takeSuggestionOnTab(event, suggestion, setTypedName) && event.key === 'Enter') {
                void (again ? update() : create())
              }
            }}
          />
          {/* Only when it has something to say, so the field stays centred on the picture. */}
          {suggestion || again ? (
            <BotNameSuggestion suggestion={suggestion} onTake={setTypedName} compact>
              {again ? (
                <span className="truncate text-xs leading-4 text-muted-foreground">
                  {t('bots.import.importedBefore', '{{bot}} came from this bot', {
                    bot: again.name
                  })}
                </span>
              ) : null}
            </BotNameSuggestion>
          ) : null}
        </NewBotHero>
        {/* New bot's own Computer and Agent fields, so both dialogs pick where a bot runs the same way. */}
        {again ? null : (
          <div className={SOFT_PICKERS_CLASS}>
            <BotRunsOnPicker
              hostChoice={hostChoice}
              setup={agentSetup.setup}
              model={menu.model}
              choices={choices}
              onSetupChange={agentSetup.setSetup}
              keptPermission={agentSetup.intent}
              chatDefault={agentSetup.chatDefault}
              onManageHosts={handleManageHosts}
            />
          </div>
        )}
        {picks.length > 0 ? (
          <button
            type="button"
            className="-mt-1 self-start justify-self-start rounded-sm text-xs text-muted-foreground outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none"
            disabled={creating}
            onClick={() => {
              setTypedName(null)
              setFromExport(!fromExport)
            }}
          >
            {fromExport
              ? t('bots.import.back', 'Back')
              : t('bots.import.fromExport', 'From export')}
          </button>
        ) : null}
        {read.status === 'loading' ? (
          <div
            role="status"
            aria-label={t('emptyState.bots.scanningImportBots', 'Checking this computer for bots')}
            className="space-y-2 py-1"
          >
            <Skeleton className="h-9 w-full rounded-lg" />
            <Skeleton className="h-9 w-full rounded-lg" />
          </div>
        ) : null}
        {read.status === 'failed'
          ? (() => {
              const failure = describeLoadFailure(
                read.error,
                t('emptyState.bots.importScanNoun', 'bots on this computer'),
                t,
                {
                  title: t(
                    'emptyState.bots.importScanFailed',
                    'Couldn’t check this computer for bots'
                  ),
                  preserveTitle: true
                }
              )
              return (
                <EmptyState
                  size="row"
                  kind={failure.kind}
                  title={failure.title}
                  description={failure.description}
                  details={failure.details}
                  primaryAction={{ retry: true, onClick: read.retry }}
                  className="px-0"
                />
              )
            })()
          : null}
        {exporting ? (
          <div className="space-y-2">
            {nothingFound && read.status === 'ready' ? (
              <EmptyState
                size="row"
                kind="first-use"
                title={t('emptyState.bots.noBotsToImport', 'No bots to import yet')}
                className="px-0"
              />
            ) : null}
            <ImportBotExportFields value={exported} onChange={setExported} />
            {notOnServer ? <p className="text-xs text-muted-foreground">{notOnServer}</p> : null}
          </div>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="ghost" size="sm" disabled={creating} onClick={close}>
            {t('bots.new.cancel', 'Cancel')}
          </Button>
          {again ? (
            <Button type="button" size="sm" disabled={!existing} onClick={() => void update()}>
              {t('bots.import.update', 'Update {{bot}}', { bot: again.name })}
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              disabled={!canCreate}
              onClick={() => void create()}
              busy={creating}
              busyLabel={t('bots.import.importing', 'Importing…')}
            >
              {t('bots.import.import', 'Import')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
