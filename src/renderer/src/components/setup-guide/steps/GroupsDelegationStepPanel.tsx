import React, { useState } from 'react'
import { AtSign, Forward, Plus, Users } from 'lucide-react'
import { LazyBotGroupMembersDialog } from '@/components/bots/lazy-bot-dialogs'
import { Button } from '@/components/ui/button'
import { useTranslate } from '@/i18n/use-translate'
import { useBotGroups } from '@/lib/bot-group-list'

export function GroupsDelegationStepPanel(): React.JSX.Element {
  const t = useTranslate()
  const groups = useBotGroups()
  const [newGroupOpen, setNewGroupOpen] = useState(false)

  return (
    <div className="max-w-3xl space-y-5">
      <div className="divide-y divide-settings-divider rounded-settings-group border border-border bg-settings-surface">
        <div className="flex items-start gap-3 px-3 py-[9px]">
          <Users className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 space-y-0.5">
            <div className="text-[13px] font-medium text-foreground">
              {t('quickTips.groups.peopleBotsTitle', 'People and Bots in one Group')}
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t(
                'quickTips.groups.peopleBotsDescription',
                'Invite teammates and Bots into a shared Group room so everyone collaborates in one timeline.'
              )}
            </p>
          </div>
        </div>
        <div className="flex items-start gap-3 px-3 py-[9px]">
          <AtSign className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 space-y-0.5">
            <div className="text-[13px] font-medium text-foreground">
              {t('quickTips.groups.delegateTitle', '@mention & inline handoff cards')}
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t(
                'quickTips.groups.delegateDescription',
                'Type @ to call an invited Bot into the thread and delegate subtasks with inline handoff cards.'
              )}
            </p>
          </div>
        </div>
        <div className="flex items-start gap-3 px-3 py-[9px]">
          <Forward className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 space-y-0.5">
            <div className="text-[13px] font-medium text-foreground">
              {t('quickTips.groups.contextMenuTitle', 'Hand off to agent or Forward to…')}
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t(
                'quickTips.groups.contextMenuDescription',
                'Right-click any message in a DM, Bot chat, or Group to Hand off to agent or Forward to… another conversation.'
              )}
            </p>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" onClick={() => setNewGroupOpen(true)}>
          <Plus className="size-3.5" />
          {t('quickTips.groups.newGroupButton', 'New Group')}
        </Button>
        {groups.length > 0 ? (
          <span className="text-2xs text-muted-foreground tabular-nums">
            {groups.length === 1
              ? t('quickTips.groups.oneGroup', '1 Group active')
              : t('quickTips.groups.manyGroups', '{{count}} Groups active', {
                  count: groups.length
                })}
          </span>
        ) : null}
      </div>

      {newGroupOpen ? <LazyBotGroupMembersDialog onClose={() => setNewGroupOpen(false)} /> : null}
    </div>
  )
}
