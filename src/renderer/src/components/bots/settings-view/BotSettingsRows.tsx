// The settings view's inset groups and rows: a muted card of rows under a small heading, with an optional foot line.
import { createContext, useContext } from 'react'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/class-names'
import type { BotSettingsPage } from './bot-settings-place'

/** True while the bot's host is unreachable: rows still open their subpage; their end controls are off. */
export const SettingsControlsOffContext = createContext(false)

// Hairlines between rows start at the text, under an icon only when both rows have one.
// Direct children mark themselves with `data-inset-row` (set by SettingsInsetRow) instead of
// using universal `> * + *`, which triggers Blink full-BODY subtree restyles on body insertions.
const INSET_GROUP = cn(
  'in-[.settings-view-shell]:[&>[data-inset-row]+[data-inset-row]]:before:right-(--row-bleed,0px) in-[.settings-view-shell]:[&>[data-inset-row]+[data-inset-row]]:before:left-(--row-bleed,0px) in-[.settings-view-shell]:[&>[data-inset-row][data-row-icon]+[data-inset-row][data-row-icon]]:before:left-[calc(var(--row-bleed,0px)+var(--row-icon-width,16px)+10px)]',
  // The Settings page draws no card, so there is nothing to clip to: rows that press reach past the text column.
  'overflow-hidden rounded-[10px] bg-foreground/[0.035] in-[.settings-view-shell]:overflow-visible',
  '[&>[data-inset-row]+[data-inset-row]]:relative [&>[data-inset-row]+[data-inset-row]]:before:pointer-events-none [&>[data-inset-row]+[data-inset-row]]:before:absolute [&>[data-inset-row]+[data-inset-row]]:before:top-0',
  "[&>[data-inset-row]+[data-inset-row]]:before:right-0 [&>[data-inset-row]+[data-inset-row]]:before:left-3 [&>[data-inset-row]+[data-inset-row]]:before:border-t [&>[data-inset-row]+[data-inset-row]]:before:border-border [&>[data-inset-row]+[data-inset-row]]:before:content-['']",
  '[&>[data-inset-row][data-row-icon]+[data-inset-row][data-row-icon]]:before:left-[38px]'
)

export function SettingsInsetGroup({
  title,
  action,
  foot,
  children,
  className,
  overflowVisible = false
}: {
  title?: React.ReactNode
  /** At the heading's end, such as Add. */
  action?: React.ReactNode
  foot?: React.ReactNode
  children: React.ReactNode
  className?: string
  /** Lets a popup open past the card; only for groups whose rows draw no edge-to-edge fill. */
  overflowVisible?: boolean
}): React.JSX.Element {
  return (
    <section className={cn('flex min-w-0 flex-col gap-1.5', className)}>
      {title || action ? (
        <div data-settings-inset-heading="" className="flex min-h-5 items-center gap-1.5 px-3">
          <h3
            data-settings-group-heading=""
            className="flex min-w-0 flex-1 items-center gap-1.5 text-xs font-medium text-muted-foreground"
          >
            {title}
          </h3>
          {action}
        </div>
      ) : null}
      <div
        data-settings-inset-card=""
        className={cn('@container/inset-group', INSET_GROUP, overflowVisible && 'overflow-visible')}
      >
        {children}
      </div>
      {foot ? (
        <p className="px-3 in-[.settings-view-shell]:px-0 text-xs leading-[17px] text-muted-foreground">
          {foot}
        </p>
      ) : null}
    </section>
  )
}

type SettingsInsetRowProps = {
  icon?: React.ReactNode
  title: React.ReactNode
  detail?: React.ReactNode
  /** The second line wraps instead of truncating, for descriptions. */
  wrapDetail?: boolean
  /** A short muted value at the row's end, such as "Local Mac"; shown only when it fits whole. */
  value?: string | null
  /** A control at the row's end (a switch, a button). Without one, `onOpen` draws a chevron. */
  end?: React.ReactNode
  onOpen?: () => void
  /** The subpage it opens, so Back returns focus here. */
  page?: BotSettingsPage
  /** Wraps the end control under the text when narrow (`'wide'` wraps earlier for wide controls like selects). */
  wrapEnd?: boolean | 'wide'
  muted?: boolean
  className?: string
}

/** A row's box; exported for rows that hold their own controls, such as an ordered fallback. */
export const SETTINGS_INSET_ROW_CLASS =
  'flex min-h-11 w-full min-w-0 items-center gap-x-2.5 gap-y-2 py-2 pr-2.5 pl-3 in-[.settings-view-shell]:px-0 in-data-bot-settings-root:min-h-9 in-data-bot-settings-root:py-1 text-left text-[13px] outline-none'

/** On the Settings page a row that presses gets a rounded fill with room around its content, like Settings' own rows. */
const SETTINGS_PAGE_PRESS_ROW_CLASS =
  'in-[.settings-view-shell]:-mx-3 in-[.settings-view-shell]:w-[calc(100%+1.5rem)] in-[.settings-view-shell]:rounded-xl in-[.settings-view-shell]:px-3 in-[.settings-view-shell]:[--row-bleed:12px]'

const WRAP_ROW_CLASS = {
  compact: 'flex-wrap @[320px]/inset-group:flex-nowrap',
  wide: 'flex-wrap @[420px]/inset-group:flex-nowrap'
} as const

const WRAP_END_CLASS = {
  compact: 'min-w-0 basis-full @[320px]/inset-group:basis-auto',
  wide: 'min-w-0 basis-full @[420px]/inset-group:basis-auto'
} as const

const WRAP_END_ICON_INDENT_CLASS = {
  compact: 'pl-6.5 @[320px]/inset-group:pl-0',
  wide: 'pl-6.5 @[420px]/inset-group:pl-0'
} as const

function RowText({
  icon,
  title,
  detail,
  wrapDetail,
  value,
  muted
}: Pick<
  SettingsInsetRowProps,
  'icon' | 'title' | 'detail' | 'wrapDetail' | 'value' | 'muted'
>): React.JSX.Element {
  return (
    <>
      {icon ? (
        <span
          className={cn(
            // At least the glyph's 16px; an avatar is wider and must not spill out of the row.
            'flex min-w-4 shrink-0 justify-center text-muted-foreground [&_svg]:size-4 in-data-bot-settings-root:[&_svg]:size-3.5',
            detail ? 'self-start pt-px in-data-bot-settings-root:pt-0.5' : null
          )}
        >
          {icon}
        </span>
      ) : null}
      {/* With a value, the title keeps its width up to 70% and the value gives way first. */}
      <span className={cn('min-w-0', value ? 'max-w-[70%] flex-[1_0_auto]' : 'flex-1')}>
        <span
          className={cn(
            'block truncate font-medium leading-[18px]',
            muted ? 'text-muted-foreground' : null
          )}
        >
          {title}
        </span>
        {detail ? (
          <span
            className={cn(
              'block text-xs leading-4 text-muted-foreground',
              wrapDetail ? 'break-words' : 'truncate'
            )}
          >
            {detail}
          </span>
        ) : null}
      </span>
      {value ? (
        // Whole or not at all: a value wider than its room wraps past the empty first item onto a
        // clipped second line. Screen readers still hear "Computer, Local Mac" as the row's name.
        <span className="ml-auto flex h-4 min-w-0 flex-wrap justify-end overflow-hidden text-xs leading-4 text-muted-foreground">
          <span aria-hidden className="h-4 w-0 shrink-0" />
          <span className="shrink-0 whitespace-nowrap">
            <span className="sr-only">, </span>
            {value}
          </span>
        </span>
      ) : null}
    </>
  )
}

/** One row: opens a subpage when it has `onOpen` and no `end`; otherwise holds its control. */
export function SettingsInsetRow({
  end,
  onOpen,
  page,
  wrapEnd,
  className,
  ...text
}: SettingsInsetRowProps): React.JSX.Element {
  const controlsOff = useContext(SettingsControlsOffContext)
  const wrapMode = wrapEnd === 'wide' ? 'wide' : wrapEnd ? 'compact' : null
  const spaciousRootPadding = Boolean(text.detail || wrapMode)
  if (onOpen && end === undefined) {
    return (
      <button
        type="button"
        data-inset-row=""
        data-settings-page={page}
        data-row-icon={text.icon ? '' : undefined}
        onClick={onOpen}
        className={cn(
          SETTINGS_INSET_ROW_CLASS,
          SETTINGS_PAGE_PRESS_ROW_CLASS,
          spaciousRootPadding ? 'in-data-bot-settings-root:py-2' : null,
          'transition-colors hover:bg-accent/60 focus-visible:bg-accent/60',
          className
        )}
      >
        <RowText {...text} />
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
      </button>
    )
  }
  return (
    <div
      data-inset-row=""
      data-row-icon={text.icon ? '' : undefined}
      className={cn(
        SETTINGS_INSET_ROW_CLASS,
        spaciousRootPadding ? 'in-data-bot-settings-root:py-2' : null,
        wrapMode ? WRAP_ROW_CLASS[wrapMode] : null,
        onOpen
          ? cn(SETTINGS_PAGE_PRESS_ROW_CLASS, 'transition-colors has-[>button:hover]:bg-accent/60')
          : null,
        className
      )}
    >
      {onOpen ? (
        // The text opens the subpage; the control at the end acts on its own.
        <button
          type="button"
          data-settings-page={page}
          onClick={onOpen}
          className="-my-2 -ml-3 flex min-w-0 flex-1 items-center gap-2.5 self-stretch py-2 pl-3 in-data-bot-settings-root:-my-1 in-data-bot-settings-root:py-1 text-left outline-none focus-visible:bg-accent/60 in-[.settings-view-shell]:rounded-l-xl"
        >
          <RowText {...text} />
        </button>
      ) : (
        <RowText {...text} />
      )}
      {end ? (
        <fieldset
          disabled={controlsOff}
          className={cn(
            'flex shrink-0 items-center gap-1.5',
            wrapMode ? WRAP_END_CLASS[wrapMode] : null,
            wrapMode && text.icon ? WRAP_END_ICON_INDENT_CLASS[wrapMode] : null
          )}
        >
          {end}
        </fieldset>
      ) : null}
    </div>
  )
}
