import * as React from 'react'
import * as TooltipPrimitive from 'radix-ui/tooltip'

import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '@/lib/class-names'
import { isKeyboardOrVirtualFocus } from '@/lib/keyboard/keyboard-input-modality'
import { PortalContainerContext, usePortalContainer } from './portal-container-context'
import { OVERLAY_TIER, OverlayLayerContext, useOverlayLayerZ } from './overlay-layer-context'

function TooltipProvider({
  delayDuration = 400,
  skipDelayDuration = 300,
  disableHoverableContent = true,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  // Labels must not stay open through pointer hover and block the controls they describe.
  return (
    <TooltipPrimitive.Provider
      data-slot="tooltip-provider"
      delayDuration={delayDuration}
      skipDelayDuration={skipDelayDuration}
      disableHoverableContent={disableHoverableContent}
      {...props}
    />
  )
}

function Tooltip({ ...props }: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  return <TooltipPrimitive.Root data-slot="tooltip" {...props} />
}

function TooltipTrigger({
  onFocus,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return (
    <TooltipPrimitive.Trigger
      data-slot="tooltip-trigger"
      onFocus={(event) => {
        onFocus?.(event)
        // Why: focus restored to the trigger after a mouse-closed dialog/menu/panel must not pop the
        // label; preventDefault skips Radix's open-on-focus unless keyboard or assistive tech moved focus.
        if (!isKeyboardOrVirtualFocus()) {
          event.preventDefault()
        }
      }}
      {...props}
    />
  )
}

const TAB_PREVIEW_CLASSES =
  'knotport-popover-glass w-64 max-w-[calc(100vw-1rem)] rounded-xl p-3 text-xs text-popover-foreground motion-safe:animate-in motion-safe:fade-in-0 data-[state=closed]:animate-none'

const DEFAULT_TOOLTIP_CLASSES =
  'knotport-popover-glass pointer-events-none w-fit max-w-[min(320px,calc(100vw-1rem),var(--radix-tooltip-content-available-width,100vw))] origin-(--radix-tooltip-content-transform-origin) animate-in px-2.5 py-1 whitespace-normal break-words leading-snug text-balance text-popover-foreground fade-in-0 zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95'

const tooltipContentVariants = cva('z-[90] rounded-lg text-2xs', {
  variants: {
    variant: {
      default: DEFAULT_TOOLTIP_CLASSES,
      borderless: [DEFAULT_TOOLTIP_CLASSES, 'border-0 bg-popover shadow-md'],
      'tab-preview': ['pointer-events-none', TAB_PREVIEW_CLASSES],
      // Why: a preview with its own controls takes the pointer; pair it with hoverable content.
      'tab-preview-interactive': TAB_PREVIEW_CLASSES,
      // An interactive card over a lifted surface such as the sidebar: the shared floating glass.
      'notice-card':
        'w-64 max-w-[calc(100vw-1rem)] bg-(--floating-glass-surface) p-3 text-xs text-popover-foreground shadow-(--floating-glass-shadow) [-webkit-backdrop-filter:var(--floating-glass-filter)] [backdrop-filter:var(--floating-glass-filter)] [--accent:var(--notice-accent)] [--muted-foreground:var(--notice-muted-foreground)] motion-safe:animate-in motion-safe:fade-in-0 data-[state=closed]:animate-none'
    },
    wrap: {
      default: '',
      // Why: balanced lines in a capped box leave it part-empty; normal wrap fills each line.
      normal: 'text-wrap'
    }
  },
  defaultVariants: { variant: 'default', wrap: 'default' }
})

const GLASS_ARROW_CLASSES =
  'translate-y-[calc(-50%_+_1px)] rounded-br-[2px] bg-floating-surface fill-transparent'

// Match the arrow fill to the surface so the tip reads as part of the card.
const tooltipArrowVariants = cva('size-2.5 rotate-45', {
  variants: {
    variant: {
      default: GLASS_ARROW_CLASSES,
      borderless: 'translate-y-[calc(-50%_+_1px)] rounded-br-[2px] bg-popover fill-transparent',
      'tab-preview': GLASS_ARROW_CLASSES,
      'tab-preview-interactive': GLASS_ARROW_CLASSES,
      'notice-card':
        'translate-y-[calc(-50%_+_1px)] rounded-br-[2px] bg-(--floating-glass-surface) fill-transparent'
    }
  },
  defaultVariants: { variant: 'default' }
})

function TooltipContent({
  className,
  sideOffset = 0,
  collisionPadding = 8,
  showArrow = true,
  portalContainer,
  variant,
  wrap,
  children,
  style,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content> &
  VariantProps<typeof tooltipContentVariants> & {
    showArrow?: boolean
    onPlaced?: () => void
    portalContainer?: HTMLElement | null
  }) {
  const container = usePortalContainer(portalContainer)
  const layer = useOverlayLayerZ(OVERLAY_TIER.tooltip, className, style)
  return (
    <PortalContainerContext value={container}>
      <TooltipPrimitive.Portal container={container ?? undefined}>
        <TooltipPrimitive.Content
          data-slot="tooltip-content"
          sideOffset={sideOffset}
          collisionPadding={collisionPadding}
          // Tooltip portals must layer above the menus/popovers that trigger them.
          className={cn(tooltipContentVariants({ variant, wrap }), className)}
          style={layer.style}
          {...props}
        >
          <OverlayLayerContext value={layer.z}>{children}</OverlayLayerContext>
          {showArrow ? (
            <TooltipPrimitive.Arrow
              className={tooltipArrowVariants({ variant: variant ?? 'default' })}
            />
          ) : null}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </PortalContainerContext>
  )
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider }
