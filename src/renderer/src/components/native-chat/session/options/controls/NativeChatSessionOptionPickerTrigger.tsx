import { ChevronDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { PopoverTrigger } from '@/components/ui/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { AgentVariantIcon } from '@/components/agent/icons/AgentVariantIcon'
import { isTuiAgent } from '../../../../../../../shared/agent-launch/catalog/tui-agent-config'

export function NativeChatSessionOptionPickerTrigger({
  triggerRef,
  ...props
}: {
  agentIcon?: string | null
  agentLabel?: string | null
  modelLabel: string
  /** The options' values, shown after the model; empty when there are none to show. */
  optionsLabel: string
  accessibleName: string
  tooltipLabel: string
  pendingSwitchHint?: string | null
  disabled: boolean
  disabledReason: string | null
  dispatched: boolean
  triggerRef: React.Ref<HTMLButtonElement>
  onKeyDown: React.KeyboardEventHandler<HTMLButtonElement>
  onPrewarm?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const agent = props.agentIcon && isTuiAgent(props.agentIcon) ? props.agentIcon : null
  const details = [
    !agent && props.agentLabel !== props.modelLabel ? props.agentLabel : null,
    props.optionsLabel
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <PopoverTrigger asChild>
          <Button
            ref={triggerRef}
            type="button"
            variant="chat-composer-tool"
            size="composer-model"
            aria-label={props.accessibleName}
            aria-disabled={props.disabled || undefined}
            className="max-w-56 group-data-[compact=true]/toolbar:max-w-32"
            onClick={(event) => {
              if (props.disabled) {
                event.preventDefault()
              }
            }}
            onPointerEnter={() => {
              if (!props.disabled) {
                props.onPrewarm?.()
              }
            }}
            onFocus={() => {
              if (!props.disabled) {
                props.onPrewarm?.()
              }
            }}
            onKeyDown={(event) => {
              if (props.disabled) {
                if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown') {
                  event.preventDefault()
                }
                return
              }
              props.onKeyDown(event)
            }}
          >
            {agent && (
              <span className="inline-flex shrink-0" aria-hidden>
                <AgentVariantIcon agent={agent} size={14} />
              </span>
            )}
            <span className="min-w-0 truncate text-chat-foreground">{props.modelLabel}</span>
            {details && (
              <span className="max-w-20 shrink-0 truncate text-2xs font-normal group-data-[compact=true]/toolbar:max-w-12">
                <span className="group-data-[compact=true]/toolbar:hidden">· </span>
                {details}
              </span>
            )}
            <ChevronDown className="size-3" aria-hidden />
          </Button>
        </PopoverTrigger>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        <div className="space-y-0.5">
          <div className="max-w-64 [overflow-wrap:anywhere]">{props.tooltipLabel}</div>
          {props.pendingSwitchHint ? <div>{props.pendingSwitchHint}</div> : null}
          {props.disabledReason ? <div>{props.disabledReason}</div> : null}
          {props.dispatched ? (
            <div>
              {t(
                'components.native-chat.composer.sentNotConfirmed',
                'Sent to the agent — not confirmed'
              )}
            </div>
          ) : null}
        </div>
      </TooltipContent>
    </Tooltip>
  )
}
