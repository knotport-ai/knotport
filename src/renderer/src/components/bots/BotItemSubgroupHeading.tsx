export function BotItemSubgroupHeading({
  name,
  count,
  nameId,
  ...attributes
}: {
  name: string
  count: number
  nameId?: string
  'data-needs-you-group'?: string
  'data-wait-group'?: string
}): React.JSX.Element {
  return (
    <div
      {...attributes}
      className="flex h-6 min-w-0 items-end gap-1 pr-2 pb-0.5 pl-8 text-2xs select-none"
    >
      <span id={nameId} className="truncate font-semibold text-muted-foreground/80">
        {name}
      </span>
      {count > 0 ? <span className="tabular-nums text-muted-foreground">{count}</span> : null}
    </div>
  )
}
