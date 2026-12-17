import { Button } from '@/components/ui/button'

export function ProfileTopicPill({
  label,
  active,
  dataTopicId,
  onClick
}: {
  label: string
  active: boolean
  dataTopicId: string
  onClick: () => void
}): React.JSX.Element {
  return (
    <Button
      type="button"
      variant={active ? 'secondary' : 'ghost-muted'}
      size="xs"
      aria-pressed={active}
      data-now-topic-pill={dataTopicId}
      onClick={onClick}
      className="h-auto min-h-6 max-w-full text-left whitespace-normal wrap-anywhere"
    >
      {label}
    </Button>
  )
}
