import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { redactSecretLike } from '../../../../shared/crash-reporting/crash-report-redaction'

/**
 * Shared raw technical error output block with a one-click Copy button.
 * Reused by AgentCommandFailedDialog and EmptyState's collapsible Details disclosure.
 */
export function ErrorDetailsBlock({
  label,
  detailText,
  surface = 'raised',
  maxHeightClassName = 'max-h-[40vh]',
  className
}: {
  label?: string
  detailText: string
  /** `raised` matches dialog cards; `inner` sits gently on page backgrounds. */
  surface?: 'raised' | 'inner'
  maxHeightClassName?: string
  className?: string
}): React.JSX.Element {
  const t = useTranslate()
  const safeDetailText = redactSecretLike(detailText)
  const [copied, setCopied] = useState(false)
  const copiedResetTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (copiedResetTimerRef.current !== null) {
        window.clearTimeout(copiedResetTimerRef.current)
      }
    }
  }, [])

  const handleCopy = useCallback(async () => {
    try {
      await (window.api?.ui?.writeClipboardText
        ? window.api.ui.writeClipboardText(safeDetailText)
        : navigator.clipboard?.writeText(safeDetailText))
      setCopied(true)
      if (copiedResetTimerRef.current !== null) {
        window.clearTimeout(copiedResetTimerRef.current)
      }
      copiedResetTimerRef.current = window.setTimeout(() => {
        copiedResetTimerRef.current = null
        setCopied(false)
      }, 1500)
    } catch {
      /* best-effort */
    }
  }, [safeDetailText])

  const resolvedLabel =
    label ?? t('auto.components.sidebar.AutoRenameFailedDialog.74fc00776f', 'Error details')

  return (
    <div className={cn('min-w-0 space-y-1.5 text-left', className)}>
      <p className="text-xs font-medium text-foreground">{resolvedLabel}</p>
      <div className="relative">
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          onClick={() => void handleCopy()}
          aria-label={
            copied
              ? t('auto.components.sidebar.AutoRenameFailedDialog.a23b22d16f', 'Copied')
              : t('auto.components.sidebar.AutoRenameFailedDialog.eab8b45238', 'Copy error')
          }
          className="absolute right-1.5 top-1.5 text-muted-foreground hover:text-foreground"
        >
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
        </Button>
        <pre
          className={cn(
            'scrollbar-sleek scroll-stable overflow-auto rounded-md py-3 pl-3 pr-9 font-mono text-[11px] leading-4 whitespace-pre-wrap [overflow-wrap:anywhere] text-foreground',
            surface === 'raised'
              ? 'bg-surface-raised shadow-surface-raised'
              : 'bg-surface-inner text-muted-foreground',
            maxHeightClassName
          )}
        >
          {safeDetailText}
        </pre>
      </div>
    </div>
  )
}
