import { useTranslate } from '@/i18n/use-translate'
import {
  getAgentAwakeModeDescription,
  getAgentAwakeModeLabel,
  getAgentAwakeTitle
} from '../../settings/agents/behavior/agent-awake-copy'
import { AwakeFace } from '../AwakeFace'
import { StatusPopoverSegmented } from '../popover/status-popover-parts'
import { ControlCenterControlTile } from './ControlCenterTile'
import { useComputerAwake } from './use-computer-awake'

const MODES = ['off', 'auto', 'on'] as const

export function KeepAwakeTile(): React.JSX.Element {
  const t = useTranslate()
  const { mode, active, setMode } = useComputerAwake()
  return (
    <ControlCenterControlTile
      tileId="keep-awake"
      icon={<AwakeFace mode={mode} active={active} className="size-[15px]" />}
      title={t('controlCenter.keepAwake', 'Keep awake')}
      on={active}
    >
      <StatusPopoverSegmented
        inMenu
        stretch
        value={mode}
        onChange={setMode}
        ariaLabel={getAgentAwakeTitle(t)}
        options={MODES.map((value) => ({
          value,
          label: getAgentAwakeModeLabel(value, t),
          tooltip: getAgentAwakeModeDescription(value, t)
        }))}
      />
    </ControlCenterControlTile>
  )
}
