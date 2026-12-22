import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { useTranslate } from '@/i18n/use-translate'
import { HUB_CLIENT_TOKEN_PREFIX } from '../../../../../shared/mcp-hub/hub-defaults'
import type { HubClientEntry } from '../../../../../shared/mcp-hub/hub-client-views'

/** The host leaves the token out already; an entry from any other host is masked again here. */
export function setupEntryText(entryName: string | null, entry: HubClientEntry['entry']): string {
  const text = JSON.stringify(entryName ? { [entryName]: entry } : entry, null, 2)
  return text.replaceAll(/kp_mcp_v1\.[^\s"']+/g, `${HUB_CLIENT_TOKEN_PREFIX}…`)
}

export function SetupEntry({
  file,
  entryName,
  entry
}: {
  file: string | null
  entryName: string | null
  entry: HubClientEntry['entry']
}): React.JSX.Element {
  return (
    <div className="min-w-0 space-y-1.5">
      {file ? (
        <p className="font-mono text-xs text-muted-foreground wrap-anywhere">{file}</p>
      ) : null}
      <pre className="max-h-52 overflow-auto scrollbar-sleek rounded-md bg-surface-inner p-3 font-mono text-xs leading-5 whitespace-pre-wrap text-foreground wrap-anywhere">
        {setupEntryText(entryName, entry)}
      </pre>
    </div>
  )
}

export function AgentSetupEntryDialog({
  label,
  entry,
  onClose
}: {
  label: string
  entry: HubClientEntry
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent density="compact">
        <DialogHeader>
          <DialogTitle>
            {t('settings.connections.agents.entryTitle', 'Setup entry for {{name}}', {
              name: label
            })}
          </DialogTitle>
          <DialogDescription>
            {t(
              'settings.connections.agents.entryDescription',
              'What Knotport wrote. The key is hidden; attach again to replace it.'
            )}
          </DialogDescription>
        </DialogHeader>
        <SetupEntry {...entry} />
      </DialogContent>
    </Dialog>
  )
}
