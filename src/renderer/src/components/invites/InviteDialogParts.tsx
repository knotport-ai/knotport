// The pieces every invite window is built from: soft panels without outlines, and quiet rows on them.
import { useId, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { PersonFace } from '../people/people-view-model'
import { copyInviteText } from './copy-invite-link'

export function SoftPanel({ className, ...props }: React.ComponentProps<'div'>): React.JSX.Element {
  return (
    <div
      className={cn('min-w-0 rounded-xl bg-foreground/4 p-3 dark:bg-foreground/6', className)}
      {...props}
    />
  )
}

/** An uploaded picture comes inside the answer itself. Any other address would be fetched from a stranger's
 *  choice, so the drawn face stands in for it. */
export function inviteFace(avatarUrl: string | null, seed: string): PersonFace {
  return avatarUrl?.toLowerCase().startsWith('data:image/')
    ? { kind: 'picture', src: avatarUrl }
    : { kind: 'generated', seed }
}

export function InviteSectionTitle({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <h3 className="text-xs leading-4 font-medium text-muted-foreground">{children}</h3>
}

export function InviteSwitchRow({
  label,
  detail,
  checked,
  disabled,
  onChange
}: {
  label: string
  detail?: string
  checked: boolean
  disabled?: boolean
  onChange: (checked: boolean) => void
}): React.JSX.Element {
  const id = useId()
  return (
    <div className="flex items-start gap-3">
      <label htmlFor={id} className="min-w-0 flex-1 cursor-pointer">
        <span className="block text-[13px] leading-[18px]">{label}</span>
        {detail ? (
          <span className="block text-xs leading-4 text-muted-foreground">{detail}</span>
        ) : null}
      </label>
      <Switch
        id={id}
        size="compact"
        className="mt-0.5"
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
      />
    </div>
  )
}

/** Copies on press and says so in place for a moment. */
export function InviteCopyButton({
  text,
  copied: copiedAtStart = false,
  variant = 'secondary-pill'
}: {
  text: string
  /** The link went to the clipboard already, when it was made. */
  copied?: boolean
  variant?: 'secondary-pill' | 'ghost-muted'
}): React.JSX.Element {
  const t = useTranslate()
  const mounted = useMountedRef()
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>(
    copiedAtStart ? 'copied' : 'idle'
  )
  return (
    <Button
      type="button"
      variant={variant}
      size="toolbar"
      aria-live="polite"
      onClick={() => {
        void copyInviteText(text).then((done) => {
          if (mounted.current) {
            setState(done ? 'copied' : 'failed')
          }
        })
      }}
    >
      {state === 'copied' ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      {state === 'copied'
        ? t('invites.copied', 'Copied')
        : state === 'failed'
          ? t('invites.copyFailed', 'Couldn’t copy')
          : t('invites.copy', 'Copy')}
    </Button>
  )
}

/** A link in the one moment it can be read: nothing shows it again later. */
export function InviteFreshLink({
  url,
  copied,
  onAnother
}: {
  url: string
  copied: boolean
  onAnother: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <SoftPanel data-invite-fresh-link="">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-[13px] leading-[18px] select-text" title={url}>
          {url.replace(/^https:\/\//, '')}
        </p>
        <div className="-mr-2 shrink-0">
          <InviteCopyButton text={url} copied={copied} variant="ghost-muted" />
        </div>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <p className="min-w-0 flex-1 text-xs leading-4 text-muted-foreground">
          {t('invites.shownOnce', 'Keep it now: the whole link is shown only once.')}
        </p>
        <div className="-mr-2.5 shrink-0">
          <Button type="button" variant="ghost-muted" size="toolbar" onClick={onAnother}>
            {t('invites.makeAnother', 'Make another')}
          </Button>
        </div>
      </div>
    </SoftPanel>
  )
}

export function InviteRowsLoading(): React.JSX.Element {
  return (
    <div className="space-y-2" aria-hidden="true">
      <Skeleton className="h-4 w-2/5" />
      <Skeleton className="h-3 w-3/5" />
    </div>
  )
}
