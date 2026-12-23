import type { NativeChatApprovalArgument } from './native-chat-approval-plain-detail'

/** The arguments of the call being approved, one named line each. A value's own line breaks stay
 *  indented under its name, so a value can never pass for another argument. */
export function NativeChatApprovalArguments({
  items
}: {
  items: readonly NativeChatApprovalArgument[]
}): React.JSX.Element {
  return (
    <>
      {items.map(({ path, name, value }) => (
        <div
          key={path}
          data-native-chat-approval-argument={name}
          className="whitespace-pre-wrap break-words pl-3 -indent-3 [overflow-wrap:anywhere]"
        >
          <span className="font-sans text-xs font-medium text-chat-foreground-faint">{name}: </span>
          <span className="text-chat-code-foreground">{value}</span>
        </div>
      ))}
    </>
  )
}
