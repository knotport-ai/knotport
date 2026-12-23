import { useState, type ReactNode } from 'react'
import { Check, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { KP_UI_BUTTON_TONES } from '../../../../../shared/kp-ui/document/kp-ui-catalog'
import {
  isKpUiCellName,
  type KpUiElementNode
} from '../../../../../shared/kp-ui/document/kp-ui-document'
import {
  readKpUiChoice,
  readKpUiFlag,
  readKpUiProp,
  readKpUiText
} from '../../../../../shared/kp-ui/document/kp-ui-props'
import { isKpUiRecord } from '../../../../../shared/kp-ui/expression/kp-ui-expression'
import { useKpUiBlockScope } from './kp-ui-block-context'

const VARIANTS = {
  primary: 'theme-accent',
  secondary: 'secondary',
  quiet: 'ghost',
  danger: 'destructive'
} as const

/** Changes cells here, tells the Bot what was decided, or both. */
export function KpUiButton({
  node,
  children
}: {
  node: KpUiElementNode
  children: ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const { scope, words, set, decision, decide } = useKpUiBlockScope()
  const [confirming, setConfirming] = useState(false)
  const question = readKpUiText(node, 'confirm', scope, words)
  const tells = node.p?.action !== undefined
  const pressed = decision?.button === node.id
  const disabled =
    readKpUiFlag(node, 'disabled', scope) || decision !== null || (tells && decide === null)

  const press = (): void => {
    setConfirming(false)
    const changes = readKpUiProp(node, 'set', scope)
    if (isKpUiRecord(changes)) {
      set(Object.fromEntries(Object.entries(changes).filter(([name]) => isKpUiCellName(name))))
    }
    if (tells) {
      decide?.(node)
    }
  }

  const button = (
    <Button
      type="button"
      size="sm"
      data-kp-ui="Button"
      variant={VARIANTS[readKpUiChoice(node, 'tone', KP_UI_BUTTON_TONES, scope)]}
      disabled={disabled}
      aria-busy={pressed && decision?.inFlight ? true : undefined}
      onClick={question && !confirming ? () => setConfirming(true) : press}
      className="max-w-full"
    >
      {pressed ? (
        decision?.inFlight ? (
          <Loader2 aria-hidden className="animate-spin motion-reduce:animate-none" />
        ) : (
          <Check aria-hidden />
        )
      ) : null}
      <span className="min-w-0 truncate">{children}</span>
    </Button>
  )
  if (!confirming || !question || disabled) {
    return <div className="flex min-w-0">{button}</div>
  }
  return (
    <div role="group" aria-label={question} className="flex min-w-0 flex-wrap items-center gap-2">
      <span className="min-w-0 [overflow-wrap:anywhere]">{question}</span>
      {button}
      <Button type="button" size="sm" variant="ghost" onClick={() => setConfirming(false)}>
        {t('common.cancel', 'Cancel')}
      </Button>
    </div>
  )
}
