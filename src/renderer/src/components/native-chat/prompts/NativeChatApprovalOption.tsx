import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { BusyButtonLabel } from '@/components/ui/BusyButtonLabel'
import { ButtonKeyHint } from '@/components/ui/ButtonKeyHint'

type NativeChatApprovalOptionProps = {
  label: string
  /** The card's default answer: filled, and focused as the card opens. */
  primary: boolean
  /** The request's text: focus starts on the default answer, past it. */
  describedBy?: string
  /** Reads as a quiet link: a sign-in request's back-out, or the footer's Deny. */
  ghost: boolean
  /** Shows that Enter answers with it. */
  enterHint?: boolean
  quiet: boolean
  disabled: boolean
  sending: boolean
  onClick: () => void
}

export function NativeChatApprovalOption({
  label,
  primary,
  describedBy,
  ghost,
  enterHint = false,
  quiet,
  disabled,
  sending,
  onClick
}: NativeChatApprovalOptionProps): React.JSX.Element {
  const t = useTranslate()
  return (
    <button
      type="button"
      data-native-chat-prompt-card-focus-target={primary || undefined}
      aria-describedby={primary ? describedBy : undefined}
      disabled={disabled}
      aria-busy={sending || undefined}
      onClick={onClick}
      className={cn(
        'rounded-[6px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50',
        quiet
          ? cn('h-6.5 text-xs font-medium', primary ? 'px-3' : 'px-2.5')
          : 'px-4 py-1.5 text-sm font-semibold',
        primary
          ? 'bg-primary text-primary-foreground hover:bg-primary/90'
          : ghost
            ? 'text-muted-foreground hover:bg-accent hover:text-accent-foreground'
            : 'bg-foreground/5 text-foreground hover:bg-foreground/10'
      )}
    >
      <BusyButtonLabel
        busy={sending}
        busyLabel={t('components.native-chat.question.sending', 'Sending…')}
      >
        {enterHint ? (
          <span className="inline-flex items-center gap-1.5">
            {label}
            <ButtonKeyHint />
          </span>
        ) : (
          label
        )}
      </BusyButtonLabel>
    </button>
  )
}
