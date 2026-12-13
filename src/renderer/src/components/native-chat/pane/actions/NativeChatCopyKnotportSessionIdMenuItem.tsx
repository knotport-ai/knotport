import { Copy } from 'lucide-react'
import { toast } from 'sonner'
import { DropdownMenuItem } from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'

export type CopyKnotportIdMenuItemCopy = {
  label: string
  tooltip: string
  copied: string
  failed: string
}

// Module level: React Compiler can't lower try/catch/finally inside a component.
async function copyKnotportId(
  resolveKnotportSessionId: () => Promise<string | null>,
  copy: CopyKnotportIdMenuItemCopy,
  onSettled: (() => void) | undefined
): Promise<void> {
  try {
    const knotportSessionId = await resolveKnotportSessionId()
    if (knotportSessionId) {
      await window.api.ui.writeClipboardText(knotportSessionId)
      toast.success(copy.copied)
    } else {
      toast.error(copy.failed)
    }
  } catch {
    toast.error(copy.failed)
  } finally {
    onSettled?.()
  }
}

/** Copies a Knotport id the host resolves at click, `knotport_session_id:<id>`; null resolves as a failure. */
export function CopyKnotportIdMenuItem({
  resolveKnotportSessionId,
  copy,
  onSettled
}: {
  resolveKnotportSessionId: () => Promise<string | null>
  copy: CopyKnotportIdMenuItemCopy
  onSettled?: () => void
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <DropdownMenuItem
          onSelect={() => void copyKnotportId(resolveKnotportSessionId, copy, onSettled)}
        >
          <Copy />
          {copy.label}
        </DropdownMenuItem>
      </TooltipTrigger>
      <TooltipContent side="right" sideOffset={8} className="max-w-[220px]">
        {copy.tooltip}
      </TooltipContent>
    </Tooltip>
  )
}

/** Copies the chat's Knotport session ID from the host: `knotport_session_id:<root>`, which `/clear` keeps. */
export function NativeChatCopyKnotportSessionIdMenuItem({
  resolveKnotportSessionId
}: {
  resolveKnotportSessionId: () => Promise<string | null>
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <CopyKnotportIdMenuItem
      resolveKnotportSessionId={resolveKnotportSessionId}
      copy={{
        label: t(
          'components.native-chat.contextMenu.copyKnotportSessionId',
          'Copy Knotport Session ID'
        ),
        tooltip: t(
          'components.native-chat.contextMenu.knotportSessionIdTooltip',
          "Knotport's ID for this chat, separate from the agent CLI's own session ID. Agents use it to refer to each other through Knotport."
        ),
        copied: t(
          'components.native-chat.contextMenu.knotportSessionIdCopied',
          'Knotport session ID copied'
        ),
        failed: t(
          'components.native-chat.contextMenu.knotportSessionIdCopyFailed',
          'Unable to copy Knotport session ID'
        )
      }}
    />
  )
}
