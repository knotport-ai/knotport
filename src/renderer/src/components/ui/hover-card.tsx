'use client'

import * as React from 'react'
import * as HoverCardPrimitive from 'radix-ui/hover-card'
import { useControllableState } from 'radix-ui/internal'
import { cva, type VariantProps } from 'class-variance-authority'

import { OVERLAY_TIER, OverlayLayerContext, useOverlayLayerZ } from './overlay-layer-context'
import { usePortalContainer } from './portal-container-context'
import { cn } from '@/lib/class-names'

const HoverCardInteractionContext = React.createContext({
  dismiss: () => {},
  reset: () => {}
})

function HoverCard({
  open: controlledOpen,
  defaultOpen,
  onOpenChange,
  ...props
}: React.ComponentProps<typeof HoverCardPrimitive.Root>) {
  const [open, setOpen] = useControllableState({
    prop: controlledOpen,
    defaultProp: defaultOpen ?? false,
    onChange: onOpenChange,
    caller: 'HoverCard'
  })
  const blocked = React.useRef(false)
  const dismiss = React.useCallback(() => {
    blocked.current = true
    setOpen(false)
  }, [setOpen])
  const reset = React.useCallback(() => {
    blocked.current = false
  }, [])
  const interaction = React.useMemo(() => ({ dismiss, reset }), [dismiss, reset])
  return (
    <HoverCardInteractionContext value={interaction}>
      <HoverCardPrimitive.Root
        data-slot="hover-card"
        {...props}
        open={open}
        onOpenChange={(next) => {
          if (!next || !blocked.current) {
            setOpen(next)
          }
        }}
      />
    </HoverCardInteractionContext>
  )
}

function HoverCardTrigger({
  onPointerDown,
  onPointerLeave,
  onContextMenu,
  onFocus,
  onBlur,
  ...props
}: React.ComponentProps<typeof HoverCardPrimitive.Trigger>) {
  const { dismiss, reset } = React.useContext(HoverCardInteractionContext)
  return (
    <HoverCardPrimitive.Trigger
      data-slot="hover-card-trigger"
      {...props}
      onPointerDown={(event) => {
        onPointerDown?.(event)
        dismiss()
      }}
      onContextMenu={(event) => {
        onContextMenu?.(event)
        dismiss()
      }}
      onPointerLeave={(event) => {
        onPointerLeave?.(event)
        reset()
      }}
      onFocus={(event) => {
        onFocus?.(event)
        // Only keyboard focus previews: a click, or focus put back after a pointer-driven Back, must not.
        if (!(event.target instanceof Element && event.target.matches(':focus-visible'))) {
          event.preventDefault()
        }
      }}
      onBlur={(event) => {
        onBlur?.(event)
        reset()
      }}
    />
  )
}

const hoverCardContentVariants = cva('', {
  variants: {
    variant: {
      default: 'w-64 p-3.5 text-xs',
      status: 'status-popover w-[352px] max-w-[calc(100vw-1rem)]',
      'link-preview':
        'flex max-h-(--radix-hover-card-content-available-height) w-96 max-w-[calc(100vw-1rem)] flex-col p-3.5 text-xs',
      'workspace-details':
        'w-[360px] max-w-[calc(100vw-2rem)] max-h-[28rem] overflow-y-auto p-3 text-xs scroll-stable scrollbar-sleek',
      // A Bot item row's peek beside its panel: a 13px title over 12px status, pills and progress, on
      // a surface its tone alone sets apart from the chat (no edge; lifted in dark).
      peek: 'scroll-stable scrollbar-sleek max-h-(--radix-hover-card-content-available-height) w-max max-w-[min(360px,var(--bot-row-card-max-width,100vw),var(--radix-hover-card-content-available-width,100vw),calc(100vw-1rem))] overflow-y-auto bg-surface-peek px-3 py-2.5 text-xs leading-normal shadow-[0_10px_32px_rgb(0_0_0/0.12)] [overflow-wrap:anywhere]',
      // A row's whole title as a light tip, for a row whose hover has nothing more to say.
      'row-title':
        'w-max max-w-[min(20rem,var(--bot-row-card-max-width,100vw),var(--radix-hover-card-content-available-width,100vw),calc(100vw-1rem))] rounded-lg px-2.5 py-1 text-xs leading-[17px] [overflow-wrap:anywhere]',
      'row-details':
        'scroll-stable scrollbar-sleek max-h-(--radix-hover-card-content-available-height) w-64 max-w-[min(var(--bot-row-card-max-width,100vw),var(--radix-hover-card-content-available-width,100vw),calc(100vw-1rem))] overflow-y-auto p-2.5 text-xs leading-4 [overflow-wrap:anywhere]'
    },
    motion: {
      default:
        'data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in motion-reduce:data-[state=open]:animate-none motion-reduce:data-[state=closed]:animate-none data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95',
      none: ''
    }
  },
  defaultVariants: { variant: 'default', motion: 'default' }
})

function HoverCardContent({
  className,
  variant,
  motion,
  align = 'center',
  sideOffset = 4,
  style,
  children,
  ...props
}: React.ComponentProps<typeof HoverCardPrimitive.Content> &
  VariantProps<typeof hoverCardContentVariants>) {
  // Opened from popover content (z-[60]) or a dialog, it stacks over that layer.
  const layer = useOverlayLayerZ(OVERLAY_TIER.hoverCard, className, style)
  return (
    <HoverCardPrimitive.Portal
      data-slot="hover-card-portal"
      container={usePortalContainer() ?? undefined}
    >
      <HoverCardPrimitive.Content
        data-slot="hover-card-content"
        align={align}
        sideOffset={sideOffset}
        // Use the same floating layer as popovers and menus.
        className={cn(
          variant !== 'peek' && variant !== 'status' && 'knotport-popover-glass',
          'z-50 origin-(--radix-hover-card-content-transform-origin) rounded-xl text-popover-foreground outline-hidden',
          hoverCardContentVariants({ variant, motion }),
          className
        )}
        style={layer.style}
        {...props}
      >
        <OverlayLayerContext value={layer.z}>{children}</OverlayLayerContext>
      </HoverCardPrimitive.Content>
    </HoverCardPrimitive.Portal>
  )
}

export { HoverCard, HoverCardTrigger, HoverCardContent }
