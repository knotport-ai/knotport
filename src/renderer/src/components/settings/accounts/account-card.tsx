import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { StatusBadge } from '@/components/ui/status-badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../ui/tooltip'

/** A small tag after an account card's name: its runtime, Active, or a sign-in to fix. */
export function AccountCardTag({
  tone,
  children
}: {
  tone: 'active' | 'runtime' | 'attention'
  children: React.ReactNode
}): React.JSX.Element {
  if (tone === 'runtime') {
    return <StatusBadge variant="tag">{children}</StatusBadge>
  }
  return <StatusBadge tone={tone === 'active' ? 'success' : 'error'}>{children}</StatusBadge>
}

/** Stands in for account cards while there are none to show, such as no saved accounts yet. */
export function AccountCardPlaceholder({
  children
}: {
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div data-settings-row="" className="py-2.5 text-xs text-muted-foreground">
      {children}
    </div>
  )
}

/** One saved account in Settings → Accounts. With `onSelect` the whole card picks it; its actions
 *  sit on top and keep their own clicks. `attention` marks something the user must fix, and as a
 *  string also tags the card with it. */
export function AccountCard({
  title,
  orderHandle,
  tags,
  active = false,
  paused = false,
  attention,
  detail,
  tooltip,
  actions,
  onSelect,
  selectDisabled = false
}: {
  title: React.ReactNode
  orderHandle?: React.ReactNode
  /** Tags before Active, such as the account's runtime. */
  tags?: React.ReactNode
  active?: boolean
  paused?: boolean
  attention?: boolean | string
  detail?: React.ReactNode
  /** Optional tooltip for the card's primary area (e.g. last signed-in time), reachable even when disabled. */
  tooltip?: string
  actions?: React.ReactNode
  onSelect?: () => void
  selectDisabled?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const body = (
    <>
      <div className="flex min-w-0 items-center gap-1.5">
        <span
          className={cn(
            'truncate text-sm font-medium',
            paused && 'text-muted-foreground opacity-75'
          )}
        >
          {title}
        </span>
        {tags}
        {active ? (
          <AccountCardTag tone="active">
            {t('auto.components.settings.AccountsPane.e74831fb6b', 'Active')}
          </AccountCardTag>
        ) : null}
        {typeof attention === 'string' ? (
          <AccountCardTag tone="attention">{attention}</AccountCardTag>
        ) : null}
      </div>
      {detail ? (
        <div
          className={cn(
            'flex min-w-0 items-center gap-1.5 text-2xs max-sm:flex-wrap',
            attention ? 'text-destructive' : 'text-muted-foreground',
            paused && !attention && 'opacity-75'
          )}
        >
          {detail}
        </div>
      ) : null}
    </>
  )
  const primaryContent = onSelect ? (
    <button
      type="button"
      onClick={() => {
        if (selectDisabled) {
          return
        }
        onSelect()
      }}
      aria-disabled={selectDisabled || undefined}
      // The stretched hit area makes the card's padding pick the account too; aria-disabled keeps tooltip focus/hover reachable.
      className="flex w-full min-w-0 flex-1 flex-col gap-0.5 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring after:absolute after:inset-0 after:rounded-md aria-disabled:cursor-default"
    >
      {body}
    </button>
  ) : (
    <div className="flex w-full min-w-0 flex-1 flex-col gap-0.5">{body}</div>
  )
  const content = (
    <div
      className={cn(
        'flex min-w-0 items-center justify-between gap-2.5 @max-[420px]:flex-col @max-[420px]:items-start',
        orderHandle ? 'flex-1' : 'w-full'
      )}
    >
      {tooltip ? (
        <Tooltip>
          <TooltipTrigger asChild>{primaryContent}</TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>
            {tooltip}
          </TooltipContent>
        </Tooltip>
      ) : (
        primaryContent
      )}
      {actions ? (
        <div className="relative flex shrink-0 items-center justify-end gap-0.5 @max-[420px]:w-full">
          {actions}
        </div>
      ) : null}
    </div>
  )
  return (
    // A flat row of its group card: Active and attention read from the card's tags, not a fill.
    <div
      data-settings-row=""
      className={cn('@container relative py-2.5 transition-colors', orderHandle && 'pl-6')}
    >
      {orderHandle ? (
        <div className="flex w-full min-w-0 items-start gap-1.5">
          {orderHandle}
          {content}
        </div>
      ) : (
        content
      )}
    </div>
  )
}
