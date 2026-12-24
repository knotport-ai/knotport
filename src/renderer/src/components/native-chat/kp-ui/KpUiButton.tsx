import { useState, type ReactNode } from 'react'
import { Check, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { KP_UI_BUTTON_TONES } from '../../../../../shared/kp-ui/document/kp-ui-catalog'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import { readKpUiChoice, readKpUiText } from '../../../../../shared/kp-ui/document/kp-ui-props'
import { useKpUiBlockScope } from './kp-ui-block-context'
import { KpUiGlyph } from './KpUiIcon'
import { useKpUiPress } from './use-kp-ui-press'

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
  const { scope, words, decision } = useKpUiBlockScope()
  const { press, disabled, key } = useKpUiPress(node)
  const [confirming, setConfirming] = useState(false)
  const question = readKpUiText(node, 'confirm', scope, words)
  const phase = decision?.button === key ? decision.phase : null

  const button = (
    <Button
      type="button"
      size="visual"
      data-kp-ui="Button"
      variant={
        decision
          ? phase
            ? 'decided-chosen'
            : 'decided'
          : VARIANTS[readKpUiChoice(node, 'tone', KP_UI_BUTTON_TONES, scope)]
      }
      disabled={disabled}
      aria-busy={phase === 'sending' ? true : undefined}
      onClick={() => {
        setConfirming(question !== null && !confirming)
        if (question === null || confirming) {
          press()
        }
      }}
      className="max-w-full"
    >
      {phase === 'sent' ? null : <KpUiGlyph name={readKpUiText(node, 'icon', scope)} aria-hidden />}
      <span className="min-w-0 truncate">{children}</span>
      {phase === 'sending' ? (
        <Loader2 aria-hidden className="animate-spin motion-reduce:animate-none" />
      ) : null}
      {phase === 'sent' ? (
        <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-theme-accent/14 px-1.5 py-px text-2xs leading-4">
          <Check aria-hidden className="size-3" />
          {t('components.native-chat.visualBlock.sent', 'Sent')}
        </span>
      ) : null}
    </Button>
  )
  if (!confirming || !question || disabled) {
    return <div className="flex min-w-0">{button}</div>
  }
  return (
    <div role="group" aria-label={question} className="flex min-w-0 flex-wrap items-center gap-2">
      <span className="min-w-0 [overflow-wrap:anywhere]">{question}</span>
      {button}
      <Button type="button" size="visual" variant="ghost" onClick={() => setConfirming(false)}>
        {t('common.cancel', 'Cancel')}
      </Button>
    </div>
  )
}
