import { Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { SwapLabel } from '@/components/ui/swap-label'
import { useTranslate } from '@/i18n/use-translate'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { usePendingWebhookSummary } from './use-webhook-data'
import { useWebhookKey } from './use-webhook-key'

/** Copies the hook's whole URL, key included, fetched from its host on click and never shown. With
 *  `onCopied` the caller confirms the copy (`copied`), so no toast. */
export function WebhookCopyUrlButton({
  target,
  hookId,
  botName,
  variant = 'outline',
  copied = false,
  onCopied
}: {
  target: RuntimeClientTarget
  hookId: string
  botName: string
  variant?: 'outline' | 'default'
  copied?: boolean
  onCopied?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const key = useWebhookKey({ target, hookId, botName })
  // Until Knotport Cloud takes the hook there is no URL; the read polls only until then, so this fills in by itself.
  const read = usePendingWebhookSummary(target, hookId)
  const pending =
    read.status === 'loading' || (read.status === 'ready' && read.value.state === 'pending')
  return (
    <Button
      type="button"
      variant={variant}
      size="xs"
      disabled={key.busy}
      busy={pending}
      busyShows="spinner"
      busyLabel={t('components.native-chat.automationSaved.gettingUrl', 'Getting the URL…')}
      onClick={() =>
        void key.copy('url', { quiet: onCopied !== undefined }).then((done) => {
          if (done) {
            onCopied?.()
          }
        })
      }
    >
      <SwapLabel
        active={copied ? 'copied' : 'copy'}
        align="center"
        options={{
          copy: t('bots.webhooks.copyUrl', 'Copy URL'),
          copied: (
            <span className="inline-flex items-center gap-1">
              <Check aria-hidden />
              {t('bots.webhooks.copied', 'Copied')}
            </span>
          )
        }}
      />
    </Button>
  )
}
