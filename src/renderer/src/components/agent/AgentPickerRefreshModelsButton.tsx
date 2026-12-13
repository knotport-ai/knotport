import { useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { retryAgentPickerCatalog } from './agent-launch-picker-acquisition'
import { keepsRicherAgentModelListing } from '../../../../shared/agent-session/options/model-catalog/agent-model-catalog-ownership'
import type { AgentPickerEntry } from '../../../../shared/agent-launch/picker/agent-launch-picker'

// A fast answer still spins long enough to read as a refresh.
const MIN_SPIN_MS = 400

/** Has the host list the agent's models again, for a list that came back short or stale. */
export function AgentPickerRefreshModelsButton({
  entry,
  disabled
}: {
  entry: AgentPickerEntry
  disabled?: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const [clicked, setClicked] = useState(false)
  const spin = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(spin.current), [])
  const { ownerKey } = entry
  if (
    !ownerKey ||
    !entry.surfaces.length ||
    entry.catalogRead === 'unsupported' ||
    (entry.agent !== 'codex' && !keepsRicherAgentModelListing(entry.agent))
  ) {
    return null
  }
  const refreshing = clicked || entry.catalogRead === 'pending'
  const label = t('agentPicker.refreshModels', 'Refresh models')
  const refresh = () => {
    setClicked(true)
    clearTimeout(spin.current)
    spin.current = setTimeout(() => setClicked(false), MIN_SPIN_MS)
    retryAgentPickerCatalog(ownerKey, entry.agent, true)
  }
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className="flex size-5 shrink-0 items-center justify-center rounded-[5px] text-muted-foreground/50 outline-none transition-colors hover:bg-black/[0.06] hover:text-foreground/80 focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 dark:hover:bg-white/[0.08] [&_svg]:size-3"
          aria-label={label}
          disabled={disabled || refreshing}
          onClick={refresh}
          // The model list picks its highlighted row on Enter; this button's keys are its own.
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              event.stopPropagation()
              refresh()
            }
          }}
        >
          <RefreshCw strokeWidth={1.85} className={cn(refreshing && 'animate-spin')} />
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
