import { COMPOSER_FOOTER_ROW_GEOMETRY } from '../editor/NativeChatComposerCard'

export function NativeChatComposerFooter({
  children
}: {
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      data-composer-footer=""
      className={`@container ${COMPOSER_FOOTER_ROW_GEOMETRY} gap-1.5 px-3 text-chat-foreground-faint`}
    >
      {children}
    </div>
  )
}
