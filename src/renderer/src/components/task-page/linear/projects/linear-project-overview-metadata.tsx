import React from 'react'
import * as z from 'zod'

import { AvatarStack } from '@/components/ui/avatar-stack'
import { Badge, BadgeOverflow } from '@/components/ui/badge'
import { PropertyBlockItem } from '@/components/ui/property-block'
import { useTranslate } from '@/i18n/use-translate'
import { lazyZodSchema } from '../../../../../../shared/schema/lazy-zod-schema'
import { linearProjectUnknownText } from './linear-project-presentation'

function LinearProjectPropertyLabel({
  icon,
  label
}: {
  icon?: React.ReactNode
  label: string
}): React.JSX.Element {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 align-top">
      {icon}
      <span className="truncate">{label}</span>
    </span>
  )
}

export function LinearProjectPropertyRow({
  label,
  value,
  icon
}: {
  label: string
  value: string
  icon?: React.ReactNode
}): React.JSX.Element {
  return (
    <PropertyBlockItem label={<LinearProjectPropertyLabel icon={icon} label={label} />} size="sm">
      {value}
    </PropertyBlockItem>
  )
}

// Names shown before the rest fold into a "+N" that names them.
const METADATA_LIST_LIMIT = 4

export function LinearProjectMetadataList({
  icon,
  label,
  items,
  wide = true
}: {
  icon?: React.ReactNode
  label: string
  /** Every name; the first few show and the rest fold into a "+N". */
  items: string[]
  /** Side by side with its siblings when false, e.g. the planning columns. */
  wide?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <PropertyBlockItem wide={wide} label={<LinearProjectPropertyLabel icon={icon} label={label} />}>
      {items.length > 0 ? (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {items.slice(0, METADATA_LIST_LIMIT).map((item) => (
            <Badge key={item} variant="outline" className="max-w-full" title={item}>
              <span className="truncate">{item}</span>
            </Badge>
          ))}
          <BadgeOverflow variant="outline" hidden={items.slice(METADATA_LIST_LIMIT)} />
        </div>
      ) : (
        <div className="text-sm text-muted-foreground">
          {t('auto.components.linear.project.view.surfaces.8bbecb2510', 'None')}
        </div>
      )}
    </PropertyBlockItem>
  )
}

type LinearProjectMember = { key: string; name: string; avatarUrl: string | null }

// The optional id and avatar a Linear member record may carry beside its name.
const LinearProjectMemberFields = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1).optional().catch(undefined),
    avatarUrl: z.string().min(1).nullish().catch(undefined)
  })
)

function linearProjectMembers(values: unknown[] | undefined): LinearProjectMember[] {
  if (!Array.isArray(values)) {
    return []
  }
  return values.flatMap((value, index) => {
    const name = linearProjectUnknownText(value)
    if (!name) {
      return []
    }
    const fields = LinearProjectMemberFields.safeParse(value)
    const id = fields.success ? fields.data.id : undefined
    const avatarUrl = fields.success ? (fields.data.avatarUrl ?? null) : null
    return [{ key: id ?? `${index}:${name}`, name, avatarUrl }]
  })
}

function LinearProjectMemberAvatar({ member }: { member: LinearProjectMember }): React.JSX.Element {
  if (member.avatarUrl) {
    return <img src={member.avatarUrl} alt="" className="size-5 shrink-0 rounded-full" />
  }
  return (
    <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-status-wash text-[10px] text-badge-neutral">
      {member.name.charAt(0).toUpperCase()}
    </span>
  )
}

// Faces shown before the rest fold into a "+N"; every name is in the stack's tooltip.
const MEMBER_STACK_LIMIT = 5

export function LinearProjectMemberList({
  label,
  members: values
}: {
  label: string
  members: unknown[] | undefined
}): React.JSX.Element {
  const t = useTranslate()
  const members = linearProjectMembers(values)
  return (
    <PropertyBlockItem wide label={<LinearProjectPropertyLabel label={label} />}>
      {members.length > 0 ? (
        <div className="flex pt-0.5">
          <AvatarStack
            focusable
            limit={MEMBER_STACK_LIMIT}
            avatars={members.map((member) => (
              <LinearProjectMemberAvatar key={member.key} member={member} />
            ))}
            names={members.map((member) => member.name)}
          />
        </div>
      ) : (
        <div className="text-sm text-muted-foreground">
          {t('auto.components.linear.project.view.surfaces.8bbecb2510', 'None')}
        </div>
      )}
    </PropertyBlockItem>
  )
}
