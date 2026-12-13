import { AlertCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

/** The small red failed chip; its output can be long, so it opens a dialog rather than a tooltip. */
export function AgentCommandFailedChip({
  label,
  ariaLabel,
  tooltip,
  tooltipSide = 'top',
  onOpen,
  onPointerDown
}: {
  label: string
  ariaLabel: string
  tooltip: string
  tooltipSide?: 'top' | 'right'
  onOpen: React.MouseEventHandler<HTMLButtonElement>
  onPointerDown?: React.PointerEventHandler<HTMLButtonElement>
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="destructive-chip"
          size="xs-compact"
          onPointerDown={onPointerDown}
          onClick={onOpen}
          onDoubleClick={onOpen}
          aria-label={ariaLabel}
        >
          <AlertCircle aria-hidden="true" />
          <span>{label}</span>
        </Button>
      </TooltipTrigger>
      <TooltipContent side={tooltipSide} sideOffset={tooltipSide === 'right' ? 8 : 4}>
        {tooltip}
      </TooltipContent>
    </Tooltip>
  )
}
