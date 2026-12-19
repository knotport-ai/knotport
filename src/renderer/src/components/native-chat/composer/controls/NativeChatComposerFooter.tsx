export function NativeChatComposerFooter({
  children
}: {
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      data-composer-footer=""
      className="@container mt-1 flex h-5.5 shrink-0 min-w-0 items-center gap-1.5 px-3 text-2xs text-chat-foreground-faint"
    >
      {children}
    </div>
  )
}
