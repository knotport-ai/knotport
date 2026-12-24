// Under a bot's picture: say who to draw, add a picture to restyle, pick who draws it.
import React, { useEffect, useRef } from 'react'
import { ArrowUp, ChevronDown, ImageIcon, ImagePlus, Square, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { ImeInput } from '@/lib/text-input/ime/ime-text-field'
import { cn } from '@/lib/class-names'
import { AgentIcon } from '../../agent/icons/AgentIcon'
import { Activity } from '../../icons/motion-line-icons'
import {
  BOT_AVATAR_DRAWERS,
  BOT_AVATAR_PAINTERS,
  MAX_AVATAR_PROMPT_LENGTH
} from '../../../../../shared/rpc-contract/bot-avatar-params'
import { BOT_AVATAR_ACCEPT } from '../bot-avatar-intake'
import { botAgentLabel } from '../bot-presentation'
import { useIntakeErrorMessage } from '../BotPictureIntakeLine'
import type { AvatarLook } from './avatar-look'
import { AvatarLookTile } from './AvatarLookTile'
import type { AvatarStudio, AvatarStudioKind } from './use-avatar-studio'

const BAR_BUTTON =
  'flex h-[26px] shrink-0 cursor-pointer items-center justify-center gap-1 rounded-md px-1.5 text-muted-foreground outline-none hover:bg-foreground/8 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 aria-expanded:bg-foreground/8 aria-expanded:text-foreground'

export function AvatarStudioBar({
  studio,
  current,
  onChoose,
  disabled = false,
  compact = false
}: {
  studio: AvatarStudio
  /** The look shown above, marked among the ones made. */
  current: AvatarLook | null
  onChoose: (look: AvatarLook) => void
  disabled?: boolean
  /** In a popover, narrower than the dialog. */
  compact?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const inputRef = useRef<HTMLInputElement>(null)
  const { open } = studio
  useEffect(() => {
    if (open) {
      inputRef.current?.focus({ preventScroll: true })
    }
  }, [open])
  if (!open) {
    return null
  }
  const drawing = studio.status.kind === 'drawing'
  return (
    <div
      data-avatar-studio=""
      className="animate-in fade-in-0 slide-in-from-top-1 duration-200 motion-reduce:animate-none"
    >
      <div className="flex h-9 items-center gap-1 rounded-[10px] bg-foreground/4 pr-[5px] pl-[5px] transition-colors focus-within:bg-foreground/5 dark:bg-foreground/6 dark:focus-within:bg-foreground/8">
        <ReferenceButton studio={studio} disabled={disabled || drawing} />
        <ImeInput
          ref={inputRef}
          aria-label={t('bots.avatar.studio.describe', 'Describe the character')}
          placeholder={
            studio.reference
              ? t('bots.avatar.studio.alsoPlaceholder', 'Anything to change? Optional')
              : compact
                ? t('bots.avatar.studio.shortPlaceholder', 'Describe any character')
                : t(
                    'bots.avatar.studio.placeholder',
                    'Any character: a sheep, an owl, someone from an anime'
                  )
          }
          autoComplete="off"
          spellCheck={false}
          maxLength={MAX_AVATAR_PROMPT_LENGTH}
          disabled={disabled}
          value={studio.prompt}
          onChange={(event) => studio.setPrompt(event.target.value)}
          onKeyDown={(event) => {
            // Enter draws; the form's own ⌘↩ still creates the bot.
            if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey) {
              event.preventDefault()
              event.stopPropagation()
              studio.draw()
            }
          }}
          className="h-full min-w-0 flex-1 border-0 bg-transparent px-1 text-[13px] text-ellipsis outline-none placeholder:text-muted-foreground"
        />
        <DrawerMenu studio={studio} disabled={disabled || drawing} />
        {drawing ? (
          <Button
            type="button"
            size="composer-icon"
            aria-label={t('bots.avatar.studio.stop', 'Stop drawing')}
            title={t('bots.avatar.studio.stop', 'Stop drawing')}
            onClick={studio.cancel}
          >
            <Square className="size-2.5 fill-current" aria-hidden />
          </Button>
        ) : (
          <Button
            type="button"
            size="composer-icon"
            aria-label={t('bots.avatar.studio.draw', 'Draw it')}
            title={t('bots.avatar.studio.draw', 'Draw it')}
            disabled={!studio.canDraw}
            onClick={studio.draw}
          >
            <ArrowUp className="size-3.5" aria-hidden />
          </Button>
        )}
      </div>
      <div className="mt-1.5 flex min-h-9 items-center gap-2 pl-0.5">
        <StudioLine studio={studio} />
        {studio.looks.length > 0 ? (
          <div
            role="group"
            aria-label={t('bots.avatar.studio.looks', 'Pictures made just now')}
            className="scrollbar-none ml-auto flex max-w-[55%] shrink-0 gap-0.5 overflow-x-auto"
          >
            {studio.looks.map(({ id, look, by }) => (
              <button
                key={id}
                type="button"
                disabled={disabled || drawing}
                aria-pressed={look === current}
                aria-label={t('bots.avatar.studio.drawnBy', 'Drawn by {{agent}}', {
                  agent: botAgentLabel(by)
                })}
                onClick={() => onChoose(look)}
                className="shrink-0 cursor-pointer rounded-lg p-1 outline-none hover:bg-foreground/6 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-pressed:bg-foreground/10"
              >
                <AvatarLookTile look={look} className="size-7" />
              </button>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  )
}

function ReferenceButton({
  studio,
  disabled
}: {
  studio: AvatarStudio
  disabled: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const fileRef = useRef<HTMLInputElement>(null)
  const label = t('bots.avatar.studio.addReference', 'Restyle a photo or picture')
  return (
    <>
      {studio.reference ? (
        <button
          type="button"
          disabled={disabled}
          aria-label={t('bots.avatar.studio.removeReference', 'Remove the picture')}
          title={t('bots.avatar.studio.removeReference', 'Remove the picture')}
          onClick={studio.dropReference}
          className="group/reference relative size-[26px] shrink-0 cursor-pointer overflow-hidden rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none"
        >
          <img
            alt=""
            draggable={false}
            src={`data:image/png;base64,${studio.reference}`}
            className="size-full object-cover"
          />
          <span className="absolute inset-0 flex items-center justify-center bg-black/55 text-white opacity-0 group-hover/reference:opacity-100 group-focus-visible/reference:opacity-100">
            <X className="size-3" aria-hidden />
          </span>
        </button>
      ) : (
        <button
          type="button"
          disabled={disabled}
          aria-label={label}
          title={label}
          onClick={() => fileRef.current?.click()}
          className={BAR_BUTTON}
        >
          <ImagePlus className="size-3.5" strokeWidth={1.75} aria-hidden />
        </button>
      )}
      <input
        ref={fileRef}
        type="file"
        accept={BOT_AVATAR_ACCEPT}
        className="hidden"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0]
          event.currentTarget.value = ''
          if (file) {
            studio.takeReference(file)
          }
        }}
      />
    </>
  )
}

function DrawerMenu({
  studio,
  disabled
}: {
  studio: AvatarStudio
  disabled: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const { drawer, drawers } = studio
  if (!drawer || !drawers) {
    return null
  }
  const label = t('bots.avatar.studio.drawnBy', 'Drawn by {{agent}}', {
    agent: botAgentLabel(drawer)
  })
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-label={label}
          title={label}
          className={BAR_BUTTON}
        >
          <AgentIcon agent={drawer} size={13} />
          <ChevronDown className="size-3" aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent surface="status" align="end" className="min-w-52">
        <DropdownMenuRadioGroup
          value={drawer}
          onValueChange={(value) => {
            const next = BOT_AVATAR_DRAWERS.find((agent) => agent === value)
            if (next) {
              studio.pickDrawer(next)
            }
          }}
        >
          {drawers.map((agent) => (
            <DropdownMenuRadioItem key={agent} value={agent} indicator="trailing-check">
              <AgentIcon agent={agent} size={14} />
              {botAgentLabel(agent)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup
          value={studio.kind}
          onValueChange={(value) => {
            const kinds: AvatarStudioKind[] = ['drawing', 'picture']
            const next = kinds.find((kind) => kind === value)
            if (next) {
              studio.pickKind(next)
            }
          }}
        >
          <DropdownMenuRadioItem value="drawing" indicator="trailing-check">
            <Activity className="size-3.5" strokeWidth={1.6} aria-hidden />
            {t('bots.avatar.studio.moving', 'Moving drawing')}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem
            value="picture"
            indicator="trailing-check"
            disabled={!studio.canPaint}
          >
            <ImageIcon className="size-3.5" aria-hidden />
            {t('bots.avatar.studio.still', 'Still picture')}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        {studio.canPaint ? null : (
          <p className="max-w-52 px-2.5 pb-1.5 text-[11px] leading-4 text-muted-foreground">
            {drawers.some((agent) => BOT_AVATAR_PAINTERS.includes(agent))
              ? t(
                  'bots.avatar.studio.stillNeedsOther',
                  '{{agent}} can’t make still pictures. Pick Codex or Antigravity for one.',
                  { agent: botAgentLabel(drawer) }
                )
              : t(
                  'bots.avatar.studio.stillNeedsSignIn',
                  'Still pictures need Codex or Antigravity on this computer.'
                )}
          </p>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function StudioLine({ studio }: { studio: AvatarStudio }): React.JSX.Element {
  const line = useStudioLine(studio)
  const failed = studio.status.kind === 'failed' || studio.status.kind === 'reference-refused'
  return (
    <p
      role={failed ? 'alert' : 'status'}
      title={failed ? line : undefined}
      className={cn(
        'line-clamp-2 min-w-0 text-xs leading-4 text-muted-foreground',
        failed && 'text-destructive'
      )}
    >
      {line}
    </p>
  )
}

function useStudioLine({ status, drawers, drawer, looks }: AvatarStudio): string {
  const t = useTranslate()
  const intakeError = useIntakeErrorMessage()
  if (status.kind === 'reference-refused') {
    return intakeError(status.error)
  }
  if (status.kind === 'drawing') {
    const agent = botAgentLabel(status.by)
    return status.what === 'picture'
      ? t('bots.avatar.studio.painting', '{{agent}} is painting. This can take a few minutes.', {
          agent
        })
      : t('bots.avatar.studio.drawing', '{{agent}} is drawing. About a minute.', { agent })
  }
  if (status.kind === 'failed') {
    const agent = botAgentLabel(status.by)
    switch (status.reason) {
      case 'busy':
        return t(
          'bots.avatar.studio.failed.busy',
          'Other pictures are still being drawn. Try again in a minute.'
        )
      case 'no-image-tool':
      case 'no-image':
        return t(
          'bots.avatar.studio.failed.noImage',
          '{{agent}} didn’t make a picture. Try again, or draw a moving one.',
          { agent }
        )
      case 'bad-reference':
        return intakeError('type')
      case 'failed':
        return (
          status.detail ??
          t('bots.avatar.studio.failed.agent', '{{agent}} couldn’t draw it. Try again.', { agent })
        )
      case 'no-drawing':
      case 'canceled':
        return t(
          'bots.avatar.studio.failed.noDrawing',
          '{{agent}} didn’t send a drawing. Try again, or describe it another way.',
          { agent }
        )
    }
  }
  if (!drawers) {
    return t('bots.avatar.studio.findingAgents', 'Finding your agents…')
  }
  if (!drawer) {
    return t(
      'bots.avatar.studio.noAgent',
      'Set up Claude, Codex or Antigravity on this computer to draw one.'
    )
  }
  const last = looks.at(-1)
  return last
    ? t('bots.avatar.studio.drawnBy', 'Drawn by {{agent}}', { agent: botAgentLabel(last.by) })
    : t('bots.avatar.studio.plan', 'Uses your {{agent}} plan.', { agent: botAgentLabel(drawer) })
}
