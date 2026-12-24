import { ChevronDown } from 'lucide-react'
import {
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import {
  getAgentAwakeModeDescription,
  getAgentAwakeModeLabel
} from '../../settings/agents/behavior/agent-awake-copy'
import { AwakeFace } from '../AwakeFace'
import { STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS } from '../composition/status-bar-context-menu-policy'
import {
  STATUS_POPOVER_ROW_SUBTITLE,
  STATUS_POPOVER_ROW_TITLE
} from '../popover/status-popover-parts'
import { ControlCenterRowContent } from './ControlCenterRow'
import { useComputerAwake } from './use-computer-awake'

const MODES = ['off', 'auto', 'on'] as const

export function KeepAwakeRow(): React.JSX.Element {
  const t = useTranslate()
  const { mode, active, setMode } = useComputerAwake()
  const description = getAgentAwakeModeDescription(mode, t)
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger
        variant="status-two-line"
        hideChevron
        data-control-center-row="keep-awake"
      >
        <ControlCenterRowContent
          icon={<AwakeFace mode={mode} active={active} className="size-[15px]" />}
          title={t('controlCenter.keepAwake', 'Keep awake')}
          on={active}
          status={
            <span className="truncate" title={description}>
              {description}
            </span>
          }
          trailing={
            <span className="flex h-6 shrink-0 items-center gap-1 rounded-md bg-foreground/[0.07] ps-2 pe-1.5 text-[11.5px] font-medium">
              {getAgentAwakeModeLabel(mode, t)}
              <ChevronDown aria-hidden className="size-3 text-muted-foreground" />
            </span>
          }
        />
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent
        {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS}
        variant="picker"
        surface="status"
        sideOffset={7}
        alignOffset={-8}
        className="w-[260px]"
      >
        <DropdownMenuRadioGroup value={mode}>
          {MODES.map((value) => (
            <DropdownMenuRadioItem
              key={value}
              value={value}
              indicator="trailing-dot"
              // The menus stay open, so the new mode shows on its row.
              onSelect={(event) => {
                event.preventDefault()
                setMode(value)
              }}
            >
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className={STATUS_POPOVER_ROW_TITLE}>{getAgentAwakeModeLabel(value, t)}</span>
                <span className={STATUS_POPOVER_ROW_SUBTITLE}>
                  <span className="truncate">{getAgentAwakeModeDescription(value, t)}</span>
                </span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}
