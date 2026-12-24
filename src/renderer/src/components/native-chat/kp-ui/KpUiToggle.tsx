import { useId } from 'react'
import { Checkbox } from '@/components/ui/checkbox'
import { Switch } from '@/components/ui/switch'
import { KP_UI_TOGGLE_VARIANTS } from '../../../../../shared/kp-ui/document/kp-ui-catalog'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import {
  kpUiBoundCell,
  readKpUiChoice,
  readKpUiText
} from '../../../../../shared/kp-ui/document/kp-ui-props'
import { useKpUiBlockScope, useKpUiCell } from './kp-ui-block-context'
import { KpUiControlLabel } from './KpUiControlLabel'

export function KpUiToggle({ node }: { node: KpUiElementNode }): React.JSX.Element {
  const { scope, words, decision } = useKpUiBlockScope()
  const [value, setValue] = useKpUiCell(node)
  const id = useId()
  const control = {
    id,
    checked: value !== 'false' && Boolean(value)
  }
  return (
    <div data-kp-ui="Toggle" className="flex min-w-0 items-center gap-2.5">
      {readKpUiChoice(node, 'variant', KP_UI_TOGGLE_VARIANTS, scope) === 'check' ? (
        <Checkbox
          {...control}
          settled={decision !== null}
          onCheckedChange={(checked) => setValue(checked === true)}
        />
      ) : (
        <Switch {...control} tone="accent" settled={decision !== null} onCheckedChange={setValue} />
      )}
      <KpUiControlLabel
        htmlFor={id}
        label={readKpUiText(node, 'label', scope, words) ?? kpUiBoundCell(node)}
        hint={readKpUiText(node, 'hint', scope, words)}
      />
    </div>
  )
}
