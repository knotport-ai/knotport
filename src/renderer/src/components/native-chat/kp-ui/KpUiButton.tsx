import { useState, type ReactNode } from 'react'
import { Check, Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SwapLabel } from '@/components/ui/swap-label'
import { statusInk } from '@/components/ui/status-badge'
import { useTranslate } from '@/i18n/use-translate'
import { KP_UI_BUTTON_TONES } from '../../../../../shared/kp-ui/document/kp-ui-catalog'
import type { KpUiElementNode } from '../../../../../shared/kp-ui/document/kp-ui-document'
import {
  readKpUiChoice,
  readKpUiFlag,
  readKpUiProp,
  readKpUiText
} from '../../../../../shared/kp-ui/document/kp-ui-props'
import { useKpUiBlockScope } from './kp-ui-block-context'
import { KpUiGlyph } from './KpUiIcon'
import { kpUiClipboardText, useKpUiCopy } from './use-kp-ui-copy'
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
  const pressing = useKpUiPress(node)
  const { press, key } = pressing
  const { copied, copy } = useKpUiCopy()
  const [confirming, setConfirming] = useState(false)
  const question = readKpUiText(node, 'confirm', scope, words)
  const phase = decision?.button === key ? decision.phase : null
  const copies = node.p?.copy !== undefined
  // Copying tells nobody anything, so a decided block still lets the reader copy.
  const copyOnly = copies && node.p?.action === undefined && node.p?.set === undefined
  const disabled = copyOnly ? readKpUiFlag(node, 'disabled', scope) : pressing.disabled
  const glyph = readKpUiText(node, 'icon', scope)

  const button = (
    <Button
      type="button"
      size="visual"
      data-kp-ui="Button"
      data-copied={copied || undefined}
      variant={
        decision && !copyOnly
          ? phase
            ? 'decided-chosen'
            : 'decided'
          : VARIANTS[readKpUiChoice(node, 'tone', KP_UI_BUTTON_TONES, scope)]
      }
      disabled={disabled}
      busy={phase === 'sending'}
      onClick={() => {
        setConfirming(question !== null && !confirming)
        if (question !== null && !confirming) {
          return
        }
        if (copies) {
          copy(kpUiClipboardText(readKpUiProp(node, 'copy', scope), words))
        }
        if (!copyOnly) {
          press()
        }
      }}
      className="max-w-full"
    >
      {copied ? (
        <Check aria-hidden className={statusInk.success} />
      ) : copies && glyph === null ? (
        <Copy aria-hidden />
      ) : phase === 'sent' || glyph === null ? null : (
        <KpUiGlyph name={glyph} aria-hidden />
      )}
      {copies ? (
        <SwapLabel
          active={copied ? 'copied' : 'label'}
          className="min-w-0 grid-cols-[minmax(0,1fr)]"
          options={{
            label: <span className="block truncate">{children}</span>,
            copied: t('components.native-chat.visualBlock.copied', 'Copied')
          }}
        />
      ) : (
        <span className="min-w-0 truncate">{children}</span>
      )}
      {copies ? (
        <span aria-live="polite" className="sr-only">
          {copied ? t('components.native-chat.visualBlock.copied', 'Copied') : ''}
        </span>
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
