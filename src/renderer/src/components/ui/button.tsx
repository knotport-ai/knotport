import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import * as Slot from 'radix-ui/slot'

import { cn } from '@/lib/class-names'
import { BusyButtonContent } from './BusyButtonLabel'

const outlineButtonClasses =
  'border border-border bg-background text-foreground shadow-xs hover:border-muted-foreground/35 hover:bg-accent hover:text-accent-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50'

const mutedGhostButtonClasses =
  'text-muted-foreground hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50'

const disabledOnAccentButtonClasses =
  'disabled:bg-accent disabled:text-muted-foreground disabled:opacity-100 disabled:hover:bg-accent disabled:hover:text-muted-foreground'

const chatToolButtonClasses =
  'text-chat-foreground-faint hover:bg-accent hover:text-chat-foreground aria-expanded:bg-accent aria-expanded:text-chat-foreground aria-pressed:bg-theme-accent/16 aria-pressed:text-theme-accent aria-pressed:hover:bg-theme-accent/22 aria-pressed:hover:text-theme-accent'

// A focus ring drawn inside the button, for controls at the edge of a clipped list or pane.
const insetFocusRingClasses =
  'focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-md cursor-pointer text-sm font-medium tabular-nums whitespace-nowrap transition-[color,background-color,opacity] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 aria-disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: 'bg-primary text-primary-foreground hover:bg-primary/90',
        destructive:
          'bg-destructive text-white hover:bg-destructive/90 focus-visible:border-destructive focus-visible:ring-destructive/40 dark:bg-destructive/60 dark:focus-visible:ring-destructive/50',
        outline: outlineButtonClasses,
        'orchestration-tab': `${outlineButtonClasses} border-(--crew-border) bg-(--crew-surface) text-card-foreground shadow-floating dark:border-(--crew-border) dark:bg-(--crew-surface) dark:hover:bg-accent dark:hover:text-accent-foreground`,
        // An outline that must read as a control on a card: its border reaches 3:1 in both themes.
        'outline-strong': `${outlineButtonClasses} border-muted-foreground/75 hover:border-muted-foreground dark:border-muted-foreground/60 dark:hover:border-muted-foreground`,
        secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
        'pending-request':
          'bg-card text-foreground font-semibold shadow-sm hover:bg-muted dark:bg-accent dark:hover:bg-accent/80',
        // A tonal pill in dense app/connector rows: slightly higher contrast than shared `secondary`.
        'secondary-pill':
          'bg-[color-mix(in_srgb,var(--secondary),var(--secondary-foreground)_4.5%)] text-secondary-foreground hover:bg-[color-mix(in_srgb,var(--secondary),var(--secondary-foreground)_10.5%)] dark:bg-[color-mix(in_srgb,var(--secondary),var(--secondary-foreground)_6.5%)] dark:hover:bg-[color-mix(in_srgb,var(--secondary),var(--secondary-foreground)_11.5%)]',
        // A notice's one solid call to action, filled with the theme's accent (its link colour, which
        // each theme sets) and the label derived for it; the built-in accent when no label reads on
        // the theme's. Hover moves 12% toward the neutral opposite of that label (see main.css), so
        // it darkens under a light label and lightens under a dark one.
        'theme-accent':
          'bg-theme-accent-fill text-theme-accent-foreground hover:bg-theme-accent-fill-hover',
        // The buttons of a choice already made: settled and readable rather than faded, with the one
        // that was pressed in the accent's wash.
        decided: 'bg-foreground/4 text-muted-foreground disabled:opacity-100',
        'decided-chosen': 'bg-theme-accent/14 text-theme-accent-ink disabled:opacity-100',
        ghost: 'hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50',
        // A quiet secondary action under a title, such as a toast's "Show list": muted until hovered.
        'ghost-muted': mutedGhostButtonClasses,
        // `ghost-muted` at the edge of a clipped pane, where an outset focus ring would lose a side.
        'ghost-muted-inset': `${mutedGhostButtonClasses} ${insetFocusRingClasses}`,
        // `ghost-muted` for a quiet Remove that turns red only while hovered.
        'ghost-muted-destructive':
          'text-muted-foreground hover:bg-accent hover:text-destructive dark:hover:bg-accent/50',
        // `ghost-muted` for a Details toggle that stays filled while its list is open.
        'ghost-muted-disclosure': `${mutedGhostButtonClasses} aria-expanded:bg-accent aria-expanded:text-accent-foreground`,
        // A row action over its hovered row's accent fill, where ghost's accent hover would not show.
        'ghost-on-accent': `text-accent-foreground hover:bg-foreground/10 ${disabledOnAccentButtonClasses}`,
        // `ghost-on-accent` at a clipped list's edge, where an outset ring would lose a side.
        'ghost-on-accent-inset': `text-accent-foreground hover:bg-foreground/10 ${disabledOnAccentButtonClasses} ${insetFocusRingClasses}`,
        // `ghost-on-accent`'s outlined partner: outline's accent hover would not show on the accent fill.
        'outline-on-accent': `${outlineButtonClasses} hover:bg-foreground/5 ${disabledOnAccentButtonClasses} disabled:border-border disabled:shadow-none disabled:hover:border-border dark:disabled:border-border dark:disabled:bg-accent dark:disabled:hover:bg-accent`,
        disclosure:
          'text-xs focus-visible:ring-inset hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50',
        'ghost-inset': `hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50 transition-colors ${insetFocusRingClasses}`,
        // Keep icon states visible on muted fields, which share accent's light-theme fill.
        'muted-field-icon':
          'text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground focus-visible:bg-foreground/[0.08] focus-visible:text-foreground aria-expanded:bg-foreground/[0.08] aria-expanded:text-foreground data-[state=open]:bg-foreground/[0.08] data-[state=open]:text-foreground aria-pressed:bg-foreground/15 aria-pressed:text-foreground data-[active=true]:bg-foreground/15 data-[active=true]:text-foreground',
        // The head queued card's Steer: ghost, filled as the primary while the composer previews Steer queued.
        'queued-head-steer':
          'hover:bg-accent hover:text-accent-foreground dark:hover:bg-accent/50 [[data-native-chat-root]:has([data-native-chat-steer-preview=steer-queued])_&]:bg-primary [[data-native-chat-root]:has([data-native-chat-steer-preview=steer-queued])_&]:text-primary-foreground',
        link: 'text-primary underline-offset-4 hover:underline',
        // A link in muted prose that must read as clickable at rest, such as a held ask's "send anyway":
        // foreground, always underlined, at the sentence's weight.
        'link-underlined':
          'font-normal text-foreground underline underline-offset-2 focus-visible:ring-2',
        // A quiet secondary link, such as a dialog footer's "Manual steps".
        'link-muted':
          'text-muted-foreground underline-offset-4 hover:text-foreground hover:underline',
        // A body-weight link beside muted status text, such as "Couldn't check devbox  Retry": foreground so it reads as a link, underlined on hover.
        'link-quiet': 'font-normal text-foreground underline-offset-4 hover:underline',
        // A row action in an open Settings list, such as "Open settings": text at the row's edge, no fill.
        'text-action':
          'text-foreground underline-offset-4 hover:underline aria-expanded:hover:no-underline',
        // A link-style action on an error line, e.g. "Delete anyway" under a failed row.
        'destructive-link': 'text-destructive underline-offset-4 hover:underline',
        'menu-launch':
          'min-w-0 flex-1 justify-start rounded-l-[7px] rounded-r-none text-foreground',
        'menu-segment': 'rounded-l-none border-l border-border',
        // A row's trailing chevron in a menu list: spacing separates it, not a rule.
        'menu-segment-flush': 'rounded-l-none',
        'pane-title': 'pane-title-split-trigger',
        'pane-title-close': 'pane-title-close',
        // A quiet row's Remove: text only until hover, so it does not compete with the row's actions.
        'ghost-destructive':
          'text-destructive hover:bg-destructive/10 hover:text-destructive dark:hover:bg-destructive/15',
        // A status that is also its fix, e.g. "Update in Slack": loud colour, link weight.
        'warning-link': 'text-status-warning-foreground underline-offset-4 hover:underline',
        // An inline action in a menu row, e.g. an account's Sign in: accent text, underlined while hovered or highlighted.
        'theme-accent-link': `text-theme-accent underline-offset-4 hover:underline focus:underline ${insetFocusRingClasses}`,
        // Selection in navigation uses the same neutral surface for a row tool and a filter pill.
        'neutral-toggle':
          'text-muted-foreground hover:bg-accent/60 hover:text-foreground aria-pressed:bg-foreground/8 aria-pressed:text-foreground dark:aria-pressed:bg-foreground/10',
        // A segment lifts off a muted track with a shadow in light mode and a tonal step in dark.
        'neutral-segment':
          'text-muted-foreground hover:text-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-xs dark:aria-pressed:bg-foreground/12 dark:aria-pressed:shadow-none',
        'neutral-option':
          'text-muted-foreground hover:bg-accent/70 hover:text-foreground aria-pressed:bg-accent/70 aria-pressed:text-foreground',
        // A chat notice's quiet icon tool: faint until hovered or open; pressed fills with the theme accent.
        'chat-tool': chatToolButtonClasses,
        'chat-composer-tool': `${chatToolButtonClasses} focus-visible:ring-2 focus-visible:ring-ring`,
        // The chat media viewer's one affirmative action, in the note-mark blue.
        'media-note':
          'bg-media-note text-media-note-foreground hover:bg-media-note-hover focus-visible:ring-media-note-ring',
        // A ghost tool in the media viewer's glass dock: a tonal fill on hover, never a border.
        'media-dock':
          'text-media-canvas-foreground hover:bg-media-dock-hover focus-visible:ring-media-note-ring aria-disabled:cursor-default aria-disabled:hover:bg-transparent disabled:opacity-40 aria-disabled:opacity-40',
        // A secondary action on the viewer's light notes panel.
        'media-paper':
          'border border-media-paper-border bg-media-paper text-media-paper-foreground hover:bg-media-paper-hover focus-visible:ring-media-note/50',
        // A quiet action on the notes panel.
        'media-paper-ghost':
          'text-media-paper-muted hover:bg-media-paper-hover hover:text-media-paper-foreground focus-visible:ring-media-note/50',
        // A pull request's Merge: the one solid green action, in both themes.
        merge: 'bg-workspace-status-review text-white hover:bg-workspace-status-review/90',
        // A small red failure chip the user can open, e.g. a failed rebase.
        'destructive-chip':
          'border border-destructive/40 bg-destructive/10 text-destructive hover:bg-destructive/15 hover:text-destructive',
        // A failed transcript event's Retry: the failure's own tint, with no border.
        'destructive-tint':
          'bg-destructive/10 text-destructive hover:bg-destructive/15 hover:text-destructive dark:hover:bg-destructive/20',
        // A sidebar card details-row chip (e.g. agent mark stack): no background fill, subtle text emphasis on hover or while expanded.
        'sidebar-chip':
          'text-muted-foreground hover:text-worktree-sidebar-foreground aria-expanded:text-worktree-sidebar-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-worktree-sidebar-ring',
        // A filled sidebar card details-row chip (e.g. inline child worktree toggle): separates clearly from idle and active sidebar cards in every theme.
        'sidebar-chip-filled':
          'border border-worktree-sidebar-foreground/8 bg-worktree-sidebar-foreground/8 text-worktree-sidebar-foreground hover:bg-worktree-sidebar-foreground/14 focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-worktree-sidebar-ring dark:border-worktree-sidebar-foreground/10 dark:bg-worktree-sidebar-foreground/10 dark:hover:bg-worktree-sidebar-foreground/16',
        // The recommended step on a quiet notice, e.g. "Open Dictation Settings": an accent tint, no border.
        'theme-accent-soft':
          'bg-theme-accent/12 text-[color-mix(in_srgb,var(--text-link,var(--app-icon-accent-ink,var(--callout-note)))_88%,black)] hover:bg-theme-accent/18 dark:text-[color-mix(in_srgb,var(--text-link,var(--app-icon-accent-ink,var(--callout-note)))_66%,white)] dark:bg-theme-accent/16 dark:hover:bg-theme-accent/24',
        // M1 composer model selector & soft-tinted tonal pill.
        'composer-pill':
          'bg-black/[0.045] text-chat-foreground hover:bg-black/[0.08] aria-expanded:bg-black/[0.09] dark:bg-white/[0.06] dark:hover:bg-white/[0.11] dark:aria-expanded:bg-white/[0.13]',
        // M1 composer subtle circular icon control (+, shield, @, mic).
        'composer-icon':
          'text-chat-foreground-faint hover:bg-black/[0.055] hover:text-chat-foreground aria-expanded:bg-black/[0.07] aria-expanded:text-chat-foreground dark:hover:bg-white/[0.08] dark:aria-expanded:bg-white/[0.1]'
      },
      size: {
        default: 'h-9 px-4 py-2 has-[>svg]:px-3',
        // A quiet action beside 11px metadata, e.g. under a voice message's waveform.
        micro: 'h-[22px] max-w-full gap-1 rounded-[6px] px-2 text-[11px] leading-none font-medium',
        xs: "h-6 gap-1 rounded-md px-2 text-xs has-[>svg]:px-1.5 [&_svg:not([class*='size-'])]:size-3",
        // `xs` with a 6px radius, for the answers under a goal or a proposal.
        'xs-answer': 'h-6 gap-1 rounded-sm px-2 text-xs',
        // `xs` at 13px with a 6px radius, for the one action in a 36px browser notice bar.
        'xs-notice': 'h-6 gap-1 rounded-sm px-2.5 text-[13px]',
        // `sm` at 13px/600, for primary and ghost action buttons inside toast cards.
        'sm-notice': 'h-8 gap-1.5 rounded-[9px] px-3 text-[13px] font-semibold',
        // `xs` trimmed to its text, for an action inside a 32px status line.
        'xs-compact':
          "h-5 gap-1 rounded-md px-1.5 py-0.5 text-xs [&_svg:not([class*='size-'])]:size-3",
        // A `link` inside a sentence: no box of its own, so it wraps with the text and lines up with its edge.
        inlineText:
          "h-auto gap-1 rounded-sm p-0 align-baseline text-xs [&_svg:not([class*='size-'])]:size-3",
        // `inlineText` at the surrounding sentence's own size and line height, for prose not set in text-xs.
        inlineInherit:
          "h-auto gap-1 rounded-sm p-0 align-baseline text-[length:inherit] leading-[inherit] [&_svg:not([class*='size-'])]:size-3",
        /** A sidebar page's own action beside its count; its word folds away before the count does. */
        'page-action':
          'h-6 gap-1 rounded-md px-1.5 text-xs [&>span:not(.loading-spinner)]:@max-[220px]/page-header:sr-only [&>svg]:size-3.5 [&>.loading-spinner>svg]:size-3.5',
        inline: 'h-6 gap-1 px-0 has-[>svg]:px-0',
        // A ghost name inside a row label: `inline`'s height, padded so its hover fill clears the text.
        inlineChip: 'h-6 gap-1 px-1.5',
        sm: 'h-8 gap-1.5 rounded-md px-3 has-[>svg]:px-2.5',
        // A Bot visual's action inside a chat reply: 30px on the 12px label step, under 13px prose.
        visual:
          "h-7.5 gap-1.5 rounded-md px-3 text-xs has-[>svg]:px-2.5 [&_svg:not([class*='size-'])]:size-3.5",
        // A rail page's header and toolbar bands: every control there is 28px.
        toolbar: 'h-7 gap-1.5 rounded-md px-2.5 text-xs has-[>svg]:px-2',
        'responsive-sm':
          'h-8 gap-1.5 rounded-md px-3 has-[>svg]:px-2.5 @max-xs:gap-1 @max-xs:px-1.5 @max-xs:text-xs @max-xs:has-[>svg]:px-1.5',
        'sidebar-request':
          'h-[26px] w-28 gap-1.5 rounded-full px-1 text-xs @max-[244px]/people:w-[105px] @max-[244px]/people:gap-1',
        pill: "h-7 gap-1.5 rounded-full px-3 text-xs [&_svg:not([class*='size-'])]:size-3",
        // The shared "Send N notes" button; send-notes-sm is for rows shorter than 36px.
        'send-notes': 'h-7 gap-1.5 rounded-md px-2.5 text-xs font-medium has-[>svg]:px-2.5',
        'send-notes-sm': 'h-6 gap-1.5 rounded-md px-2.5 text-xs font-medium has-[>svg]:px-2.5',
        menu: 'h-8 gap-2 px-2 py-1.5 text-xs leading-5',
        // A launch-menu row's label segment, matching DropdownMenuItem's `launch` rows.
        'menu-launch': 'h-9 gap-2 px-2 text-[13px] leading-4',
        lg: 'h-10 rounded-md px-6 has-[>svg]:px-4',
        icon: 'size-9',
        'icon-xs': "size-6 rounded-md [&_svg:not([class*='size-'])]:size-3",
        // The dictation pill's round finish button.
        'icon-xs-round': "size-6 rounded-full [&_svg:not([class*='size-'])]:size-3",
        'icon-sm': 'size-8',
        // Icon form of `toolbar`, for a rail page's 28px bands.
        'icon-toolbar': 'size-7 rounded-md',
        // The chat composer's round Send/Stop/Steer, and its compact form for one-line boxes.
        'icon-round':
          'size-7 rounded-full enabled:shadow-xs active:scale-[0.96] motion-reduce:active:scale-100 pointer-coarse:size-10 disabled:opacity-100 disabled:bg-black/[0.07] disabled:text-black/30 dark:disabled:bg-white/[0.1] dark:disabled:text-white/35',
        'icon-round-compact': 'size-6 rounded-full pointer-coarse:size-8',
        'composer-pill':
          "h-[25px] gap-1 rounded-full px-2.5 text-xs [&_svg:not([class*='size-'])]:size-3",
        'composer-icon':
          "size-[26px] rounded-full [&_svg:not([class*='size-'])]:size-3.5 pointer-coarse:size-10",
        'composer-context':
          "h-5.5 gap-1 rounded-md px-2 text-2xs font-normal has-[>svg]:px-1.5 [&_svg:not([class*='size-'])]:size-3",
        'composer-model':
          "h-6.5 gap-1.5 rounded-md px-2 text-xs has-[>svg]:px-1.5 group-data-[compact=true]/toolbar:gap-1 [&_svg:not([class*='size-'])]:size-3",
        'icon-lg': 'size-10',
        // The media viewer dock's labelled tools: round 28px pills at 13px.
        'media-dock': 'h-7 gap-1.5 rounded-full px-2.5 text-[13px]',
        // The dock's icon tools, round with a 28px target; the larger is its 32px Close.
        'icon-media-dock': 'size-7 rounded-full',
        'icon-media-dock-lg': 'size-8 rounded-full',
        chip: "h-4 gap-0.5 rounded px-0.5 text-[10px] leading-none has-[>svg]:px-0.5 [&_svg:not([class*='size-'])]:size-2.5",
        // A sidebar card details-row chip (e.g. inline child toggle): `chip`'s height with 6px horizontal padding and 4px gap.
        'chip-padded':
          "h-4 gap-1 rounded px-1.5 text-[10px] leading-none has-[>svg]:px-1.5 [&_svg:not([class*='size-'])]:size-2.5",
        // A fill-free sidebar card details-row chip (agent mark stack): `chip-padded`'s height and gap, flush with the row's left edge.
        'chip-flush':
          "h-4 gap-1 rounded px-0 text-[10px] leading-none has-[>svg]:px-0 [&_svg:not([class*='size-'])]:size-2.5"
      }
    },
    defaultVariants: {
      variant: 'default',
      size: 'default'
    }
  }
)

const Button = React.forwardRef<
  HTMLButtonElement,
  React.ComponentProps<'button'> &
    VariantProps<typeof buttonVariants> & {
      asChild?: boolean
      /** Work started by this button is running: it is disabled and shows a spinner. Pass a boolean in
       *  both states, never undefined, so the button keeps one width. Not for `asChild`. */
      busy?: boolean
      /** Shown in place of the label while busy, such as "Saving…". */
      busyLabel?: React.ReactNode
      /** `spinner` draws only the spinner and leaves `busyLabel` to screen readers, so the button is no
       *  wider than its own label. For a row without room for the longer words; the default for a link
       *  inside a sentence. */
      busyShows?: 'words' | 'spinner'
    }
>(function Button(
  {
    className,
    variant = 'default',
    size = 'default',
    asChild = false,
    busy,
    busyLabel,
    busyShows = size === 'inlineText' || size === 'inlineInherit' ? 'spinner' : 'words',
    disabled,
    children,
    ...props
  },
  ref
) {
  const Comp = asChild ? Slot.Root : 'button'

  return (
    <Comp
      ref={ref}
      data-slot="button"
      data-variant={variant}
      data-size={size}
      className={cn(buttonVariants({ variant, size, className }))}
      aria-busy={busy || undefined}
      disabled={busy || disabled}
      {...props}
    >
      {busy === undefined || asChild ? (
        children
      ) : (
        <BusyButtonContent
          busy={busy}
          busyLabel={busyLabel}
          busyShows={busyShows}
          iconOnly={size?.startsWith('icon') ?? false}
        >
          {children}
        </BusyButtonContent>
      )}
    </Comp>
  )
})

export { Button, buttonVariants }
