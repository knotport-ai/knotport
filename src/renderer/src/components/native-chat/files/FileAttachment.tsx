import type { LucideIcon } from 'lucide-react'
import { Loader2, X } from 'lucide-react'
import type { MouseEvent, ReactNode } from 'react'
import { cn } from '@/lib/class-names'
import {
  chatCopyFileAttribute,
  type ChatCopyFile
} from '@/lib/clipboard/attachments/chat-attachment-copy'
import { ChatAttachmentTypeIcon } from './ChatAttachmentTypeIcon'
import {
  fileAttachmentSize,
  nativeChatFileType,
  splitFileAttachmentName
} from './file-attachment-text'

/** `standalone` is a message of its own; `embedded` belongs to the words above it; `composer` is not sent yet. */
export type FileAttachmentLayout = 'standalone' | 'embedded' | 'composer'

/** What the file sits on: the person's own side, someone else's, inside a bubble, or straight on the chat. */
export type FileAttachmentTone = 'own' | 'peer' | 'bubble' | 'canvas'

export type FileAttachmentStatus =
  /** `percent` is null when the transfer reports nothing in between. */
  | { kind: 'busy'; label: string; percent: number | null }
  | { kind: 'failed'; label: string; retry?: { label: string; name: string; run: () => void } }
  | { kind: 'unavailable'; label: string }

export type FileAttachmentAction = { name: string; icon: LucideIcon; run: () => void }

/** The whole file opens; a link where the file has an address, otherwise a button. */
export type FileAttachmentOpen = {
  href?: string
  /** Read before the name. */
  label?: string
  title: string
  onOpen: (event: MouseEvent<HTMLElement>) => void
}

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

const TONES: Record<FileAttachmentTone, string> = {
  own: 'bg-chat-user-surface',
  peer: 'bg-chat-peer-surface',
  bubble:
    'bg-chat-canvas/75 hover:bg-chat-canvas dark:bg-foreground/[0.07] dark:hover:bg-foreground/[0.12]',
  canvas: 'bg-chat-peer-surface hover:bg-chat-user-surface'
}

function FileAttachmentName({
  name,
  className
}: {
  name: string
  className?: string
}): React.JSX.Element {
  const { head, tail } = splitFileAttachmentName(name)
  return (
    <span
      className={cn(
        'flex min-w-0 font-medium whitespace-pre text-chat-foreground-strong',
        className
      )}
    >
      <span data-file-attachment-name-head="" className="min-w-0 overflow-hidden text-ellipsis">
        {head}
      </span>
      {tail ? <span className="shrink-0">{tail}</span> : null}
    </span>
  )
}

/** The transfer drawn around the icon's own square. */
function ProgressRing({ percent }: { percent: number }): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden
      className="absolute inset-0 size-full text-theme-accent-ink"
    >
      <rect
        x="1"
        y="1"
        width="38"
        height="38"
        rx="10"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        pathLength="100"
        strokeDasharray={`${percent} 100`}
        className="transition-[stroke-dasharray] duration-150 motion-reduce:transition-none"
      />
    </svg>
  )
}

function ActionButton({
  action: { name, icon: Icon, run },
  className
}: {
  action: FileAttachmentAction
  className?: string
}): React.JSX.Element {
  return (
    <button
      type="button"
      aria-label={name}
      title={name}
      onClick={run}
      className={cn(
        'pointer-events-auto flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-chat-foreground-strong transition-colors hover:bg-foreground/10',
        FOCUS_RING,
        className
      )}
    >
      <Icon className="size-4" strokeWidth={1.6} aria-hidden />
    </button>
  )
}

function RetryButton({
  retry
}: {
  retry: NonNullable<Extract<FileAttachmentStatus, { kind: 'failed' }>['retry']>
}): React.JSX.Element {
  return (
    <button
      type="button"
      aria-label={retry.name}
      title={retry.name}
      onClick={retry.run}
      className={cn(
        'pointer-events-auto shrink-0 cursor-pointer rounded font-medium text-destructive hover:underline',
        FOCUS_RING
      )}
    >
      {retry.label}
    </button>
  )
}

const REVEALED =
  'pointer-events-none opacity-0 transition-opacity group-focus-within/file:pointer-events-auto group-focus-within/file:opacity-100 group-hover/file:pointer-events-auto group-hover/file:opacity-100'
const GIVES_WAY = 'transition-opacity group-focus-within/file:opacity-0 group-hover/file:opacity-0'

const NO_ACTIONS: readonly FileAttachmentAction[] = []

/** One file in a chat, before or after it is sent. Every chat surface draws its files with this. */
export function FileAttachment({
  layout,
  tone = 'bubble',
  name,
  iconName = name,
  sizeBytes,
  status,
  open = null,
  actions = NO_ACTIONS,
  copyFile = null,
  disabled = false,
  onRemove,
  className
}: {
  layout: FileAttachmentLayout
  tone?: FileAttachmentTone
  name: string
  /** The path or name the type is read from, when the shown name has none. */
  iconName?: string
  sizeBytes?: number
  status?: FileAttachmentStatus
  open?: FileAttachmentOpen | null
  /** Shown while the file is hovered or focused. An embedded file has room for the first only. */
  actions?: readonly FileAttachmentAction[]
  /** The file its Copy file menu item copies; null where this computer does not have it. */
  copyFile?: ChatCopyFile | null
  /** Ignores the pointer, so a click selects the message instead. */
  disabled?: boolean
  onRemove?: { label: string; disabled?: boolean; run: () => void }
  className?: string
}): React.JSX.Element {
  const standalone = layout === 'standalone'
  const type = nativeChatFileType(iconName)
  const size = fileAttachmentSize(sizeBytes)
  const busy = status?.kind === 'busy' ? status : null
  const failed = status?.kind === 'failed' ? status : null
  const opens = !disabled && status === undefined ? open : null
  const shownActions = disabled || status ? [] : actions
  const icon =
    busy && (busy.percent === null || !standalone) ? (
      <Loader2 className="size-full animate-spin text-chat-foreground-faint" aria-hidden />
    ) : (
      <ChatAttachmentTypeIcon name={iconName} className="size-full" />
    )
  const face = (
    <>
      <span
        className={cn(
          'relative flex shrink-0 items-center justify-center',
          standalone
            ? 'size-10 rounded-[11px] bg-chat-canvas p-[9px] shadow-[0_1px_2px_rgba(15,23,42,0.06)] dark:bg-foreground/10 dark:shadow-none'
            : 'size-[18px]'
        )}
      >
        {icon}
        {standalone && busy && busy.percent !== null ? (
          <ProgressRing percent={busy.percent} />
        ) : null}
      </span>
      <FileAttachmentName
        name={name}
        className={cn(
          standalone ? 'text-sm leading-5' : 'text-sm leading-[18px]',
          layout === 'composer' && 'max-w-[186px]',
          status?.kind === 'unavailable' && 'text-chat-foreground-faint'
        )}
      />
    </>
  )
  const faceClass = cn(
    'flex min-w-0 text-left',
    standalone ? 'size-full items-start gap-2.5' : 'items-center gap-2'
  )
  // The target covers the whole file, while its accessible name stays just the file's.
  const targetClass = cn(
    faceClass,
    'cursor-pointer rounded-[inherit] after:absolute after:inset-0 after:rounded-[inherit] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset'
  )
  // Named here: read from its two halves, a shortened name would have a gap in the middle.
  const label = opens?.label ? `${opens.label}: ${name}` : name
  const target = !opens ? (
    <span className={faceClass} title={name}>
      {face}
    </span>
  ) : opens.href !== undefined ? (
    <a
      href={opens.href}
      aria-label={label}
      title={opens.title}
      className={targetClass}
      onClick={opens.onOpen}
    >
      {face}
    </a>
  ) : (
    <button
      type="button"
      aria-label={label}
      title={opens.title}
      className={targetClass}
      onClick={opens.onOpen}
    >
      {face}
    </button>
  )
  const note: ReactNode = standalone
    ? busy
      ? [busy.label, busy.percent === null ? null : `${busy.percent}%`].filter(Boolean).join(' · ')
      : (status?.label ?? [type, size].filter(Boolean).join(' · '))
    : busy
      ? busy.percent === null
        ? (size ?? type)
        : `${busy.percent}%`
      : (status?.label ?? size ?? type)
  const noteClass = cn(
    'min-w-0 truncate tabular-nums',
    failed ? 'text-destructive' : 'text-chat-foreground-faint'
  )
  const Root = layout === 'composer' ? 'li' : 'div'
  return (
    <Root
      data-file-attachment={layout}
      data-staged-chat-document={layout === 'composer' ? name : undefined}
      data-file-attachment-status={status?.kind}
      data-chat-copy-file={chatCopyFileAttribute(copyFile)}
      aria-busy={busy ? true : undefined}
      className={cn(
        'group/file relative max-w-full min-w-0 text-left',
        standalone
          ? 'h-[60px] w-[280px] rounded-[16px] p-2.5'
          : 'flex h-[38px] w-fit items-center gap-2 rounded-[10px] pr-[11px] pl-[9px] transition-colors',
        layout === 'composer' ? 'bg-surface-inner pr-1.5 dark:bg-foreground/[0.07]' : TONES[tone],
        disabled && 'pointer-events-none',
        className
      )}
    >
      {target}
      {/* The words beside a name are not the message's own, so find in chat passes over them. */}
      <span
        data-native-chat-find-skip=""
        className={cn(
          'pointer-events-none flex items-center select-none',
          standalone
            ? 'absolute right-2 bottom-1.5 left-[60px] h-6 justify-between gap-2 text-xs'
            : 'relative shrink-0 text-xs leading-4'
        )}
      >
        {failed?.retry && !disabled && !standalone ? (
          <RetryButton retry={failed.retry} />
        ) : (
          <span className={cn(noteClass, !standalone && shownActions.length > 0 && GIVES_WAY)}>
            {note}
          </span>
        )}
        {standalone && failed?.retry && !disabled ? <RetryButton retry={failed.retry} /> : null}
        {shownActions.length > 0 ? (
          standalone ? (
            <span className={cn('flex shrink-0 items-center', REVEALED)}>
              {shownActions.map((action) => (
                <ActionButton key={action.name} action={action} />
              ))}
            </span>
          ) : (
            <ActionButton
              action={shownActions[0]!}
              className={cn(
                'absolute top-1/2 right-1/2 translate-x-1/2 -translate-y-1/2',
                REVEALED
              )}
            />
          )
        ) : null}
      </span>
      {onRemove ? (
        <button
          type="button"
          disabled={onRemove.disabled}
          aria-label={onRemove.label}
          title={onRemove.label}
          onClick={onRemove.run}
          className={cn(
            '-ml-1 flex size-[22px] shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground disabled:pointer-events-none disabled:opacity-40',
            FOCUS_RING
          )}
        >
          <X className="size-3.5" aria-hidden />
        </button>
      ) : null}
    </Root>
  )
}
