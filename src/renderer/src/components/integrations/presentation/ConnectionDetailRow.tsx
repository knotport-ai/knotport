import { ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Collapse } from '@/components/ui/collapse'
import { cn } from '@/lib/class-names'

/** A second capability of a connection, inside its open row and on the same right-hand rail. */
export function ConnectionDetailRow({
  icon,
  name,
  detail,
  action,
  open,
  onOpenChange,
  children
}: {
  icon: React.ReactNode
  name: string
  /** Its state, under the name. */
  detail: React.ReactNode
  action?: React.ReactNode
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Kept mounted while closed, so a settings jump can land inside. */
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <>
      <div className="flex min-h-9 items-center gap-4">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <span
            aria-hidden
            className="flex size-5 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-4"
          >
            {icon}
          </span>
          <div className="min-w-0">
            <div className="text-sm text-foreground wrap-anywhere">{name}</div>
            <div className="text-xs text-muted-foreground wrap-anywhere">{detail}</div>
          </div>
        </div>
        <div className="-mr-2.5 flex shrink-0 items-center gap-1">
          {action}
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-expanded={open}
            aria-label={name}
            onClick={() => onOpenChange(!open)}
          >
            <ChevronRight
              className={cn(
                'transition-transform motion-reduce:transition-none',
                open && 'rotate-90'
              )}
            />
          </Button>
        </div>
      </div>
      <Collapse open={open} keepMounted>
        <div className="pl-[30px]">{children}</div>
      </Collapse>
    </>
  )
}
