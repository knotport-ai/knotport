import { useMemo, useState, useSyncExternalStore } from 'react'
import { isPairedWebClientWindow } from '@/app-shell/chrome/desktop-window-chrome'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { useTranslate } from '@/i18n/use-translate'
import { useBots } from '@/lib/bot-catalog'
import { botRefKey } from '@/lib/bot-hosts'
import type { Bot } from '../../../../shared/bot-types'
import type { BotGroup } from '../../../../shared/bots/bot-group'
import { botGroupPickOrder, botGroupUnchanged } from '../../../../shared/bots/bot-group-pick'
import type { GroupConversationView } from '../../../../shared/conversations/chat-view'
import type { AccountId } from '../../../../shared/conversations/people'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { GroupBotAvailability } from './GroupBotAvailability'
import { GroupBotDirectoryNotice } from '../people/BotDirectoryNotice'
import { getChatClientStore } from '../people/chat-client-store'
import type { ContactView } from '../people/people-view-model'
import { usePeople } from '../people/use-people'
import {
  mixable,
  useLiveGroupDialogSelection,
  withUnlistedMembers
} from './bot-group-members-dialog-roster'
import { groupMosaicBots } from './BotGroupMosaic'
import { BotGroupMemberHostGroup, BotGroupMemberRow } from './BotGroupMemberRow'
import { PreviewGroupBotAvailability } from './PreviewBotAvailabilityRows'
import {
  BotGroupDialogFooter,
  BotGroupFilterStatus,
  BotGroupNameBar,
  BotOnlyICanMentionButton,
  UnifiedGroupOtherBotsList,
  UnifiedGroupPeoplePicker
} from './BotGroupMembersDialogSections'
import {
  botUnavailableInCloudGroup,
  buildGroupPeopleTiles,
  otherGroupBotMembers,
  withHostedBotNames,
  copyUnifiedGroupInvite,
  openCreatedGroup,
  resolveGroupDialogMissing,
  saveLegacyBotGroupChanges,
  saveUnifiedGroupChanges,
  suggestGroupName
} from './BotGroupMembersDialogUnified'
import { useBotGroupMemberSpeakingDraft } from './BotGroupSpeakingControl'
import { BotPickFilter, BotPickRows, FILTER_FROM, filterByName } from './BotPickList'
import { useBotGroupDelete } from './use-bot-group-delete'
import { useBotPurposes } from './use-bot-purposes'

export { suggestGroupName }

const NO_CONTACTS: readonly ContactView[] = []

export function BotGroupMembersDialog({
  group,
  unifiedGroup,
  onClose
}: {
  group?: BotGroup
  unifiedGroup?: GroupConversationView
  onClose: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const listedBots = useBots()
  const chatStore = getChatClientStore()
  const chatSnapshot = useSyncExternalStore(chatStore.subscribe, chatStore.getSnapshot)
  const { snapshot: peopleSnapshot } = usePeople()
  const contacts = peopleSnapshot.kind === 'ready' ? peopleSnapshot.contacts : NO_CONTACTS
  const selfAccountId = peopleSnapshot.kind === 'ready' ? peopleSnapshot.accountId : null
  const isEditing = group !== undefined || unifiedGroup !== undefined
  const canMix = !isPairedWebClientWindow() && (!group || group.hostId === LOCAL_EXECUTION_HOST_ID)
  const hostedBots =
    chatSnapshot.status === 'ready'
      ? chatSnapshot.botDirectory?.previewEnrollment?.inspection?.accountHostedBots
      : undefined
  const allBots = useMemo(
    () =>
      withHostedBotNames(canMix ? withUnlistedMembers(listedBots, group) : listedBots, hostedBots),
    [canMix, listedBots, group, hostedBots]
  )
  const manyHosts = !isPairedWebClientWindow() && new Set(allBots.map((bot) => bot.hostId)).size > 1
  const {
    initialPeople,
    savedKeys,
    initialMentionable,
    selectedPeople,
    setSelectedPeople,
    selected,
    setSelected,
    mentionableByBotId,
    setMentionableByBotId
  } = useLiveGroupDialogSelection({
    unifiedGroup,
    group,
    selfAccountId,
    allBots
  })
  const [name, setName] = useState(unifiedGroup?.title ?? group?.name ?? '')
  const [query, setQuery] = useState('')
  const [filterUsed, setFilterUsed] = useState(false)
  const [popped, setPopped] = useState<string | null>(null)
  const purposes = useBotPurposes()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const deleteGroup = useBotGroupDelete()
  const speaking = useBotGroupMemberSpeakingDraft(group, saving)
  const order = botGroupPickOrder(savedKeys, selected)
  const picked = order.flatMap((key) => allBots.find((bot) => botRefKey(bot) === key) ?? [])
  const pickHosts = new Set(picked.map((bot) => bot.hostId))
  const hostedHere = group ? group.hostId === LOCAL_EXECUTION_HOST_ID : pickHosts.size > 1
  const needsLocal =
    canMix && hostedHere && order.length > 0 && !pickHosts.has(LOCAL_EXECUTION_HOST_ID)
  const pickedPeopleTiles = useMemo(
    () => buildGroupPeopleTiles(selectedPeople, contacts, unifiedGroup),
    [selectedPeople, contacts, unifiedGroup]
  )
  const suggestion = name.trim()
    ? null
    : suggestGroupName([...pickedPeopleTiles.map((p) => p.name), ...picked.map((bot) => bot.name)])
  const effectiveName = name.trim() || suggestion?.trim() || ''
  const isUnifiedMode =
    unifiedGroup !== undefined || selectedPeople.length > 0 || (!isEditing && order.length === 1)
  const missing = resolveGroupDialogMissing({
    isEditing,
    isUnifiedMode,
    unifiedGroup,
    selectedPeopleCount: selectedPeople.length,
    selectedBotsCount: order.length,
    needsLocal,
    effectiveName
  })
  const peopleChanged =
    selectedPeople.length !== initialPeople.length ||
    selectedPeople.some((id) => !initialPeople.includes(id))
  const mentionableChanged =
    unifiedGroup !== undefined &&
    picked.some(
      (bot) =>
        (mentionableByBotId[bot.id] ?? 'members') !== (initialMentionable[bot.id] ?? 'members')
    )
  const unchanged = unifiedGroup
    ? !peopleChanged &&
      !mentionableChanged &&
      effectiveName === unifiedGroup.title.trim() &&
      order.length === savedKeys.length &&
      order.every((k) => savedKeys.includes(k))
    : group !== undefined &&
      !speaking.changed &&
      botGroupUnchanged({ name: group.name, botIds: savedKeys }, effectiveName, order)
  const directory = chatSnapshot.status === 'ready' ? chatSnapshot.botDirectory : null
  const cloudRoster = unifiedGroup !== undefined || selectedPeople.length > 0
  const offeredBots =
    cloudRoster && directory?.previewEnrollment
      ? allBots.filter(
          (bot) =>
            selected.includes(botRefKey(bot)) || !botUnavailableInCloudGroup(bot, chatSnapshot)
        )
      : allBots
  const shownBots = filterByName(offeredBots, query, (bot) => bot.name)
  const showFilter = allBots.length > FILTER_FROM || (!group && (query !== '' || filterUsed))
  const shownByHost = group ? null : Map.groupBy(shownBots, (bot) => bot.hostId)
  const pickHost = group?.hostId ?? picked[0]?.hostId ?? null
  const elsewhere = (bot: Bot) =>
    canMix ? !mixable(bot.hostId) : pickHost !== null && bot.hostId !== pickHost
  const onDeleteGroup = () =>
    group ? void deleteGroup(group).then((ok) => (ok ? onClose() : undefined)) : undefined
  const onCopyInvite = () =>
    unifiedGroup &&
    runUnifiedNotice(
      copyUnifiedGroupInvite(unifiedGroup, t('bots.groups.inviteCopied', 'Invite link copied'))
    )
  const toggle = (bot: Bot) => {
    const key = botRefKey(bot)
    const on = selected.includes(key)
    setSelected(on ? selected.filter((x) => x !== key) : [...selected, key])
    setPopped(on ? null : key)
  }
  const togglePerson = (id: AccountId) =>
    setSelectedPeople((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))
  const toggleMentionable = (botId: string) =>
    setMentionableByBotId((prev) => ({
      ...prev,
      [botId]: (prev[botId] ?? 'members') === 'owner' ? 'members' : 'owner'
    }))
  const otherInvitedBots = otherGroupBotMembers(unifiedGroup, selfAccountId, allBots)
  const renderMember = (bot: Bot, hostLabel?: string) => {
    const key = botRefKey(bot)
    const unsynced =
      cloudRoster && !selected.includes(key) && botUnavailableInCloudGroup(bot, chatSnapshot)
    const unavailable = elsewhere(bot) || unsynced
    const isPicked = !unavailable && selected.includes(key)
    const mentionControl =
      isPicked && isUnifiedMode ? (
        <BotOnlyICanMentionButton
          botId={bot.id}
          ownerOnly={(mentionableByBotId[bot.id] ?? 'members') === 'owner'}
          disabled={saving || Boolean(unifiedGroup?.closedAt)}
          onToggle={() => toggleMentionable(bot.id)}
        />
      ) : undefined
    return (
      <BotGroupMemberRow
        key={key}
        bot={bot}
        purpose={
          unsynced
            ? t(
                'people.chat.botNotRegistered',
                'This bot hasn’t synced yet. Try again after it connects.'
              )
            : (purposes.get(key) ?? null)
        }
        on={isPicked}
        pop={!unavailable && popped === key}
        disabled={saving || unavailable || Boolean(unifiedGroup?.closedAt)}
        describedBy={elsewhere(bot) ? 'bot-group-same-computer' : undefined}
        showHost={group !== undefined && manyHosts}
        hostLabel={hostLabel}
        compact={!isEditing}
        speaking={mentionControl ?? (isPicked ? speaking.control(bot) : undefined)}
        onToggle={() => toggle(bot)}
      />
    )
  }
  const save = async () => {
    if (saving || missing || unchanged) {
      return
    }
    setSaving(true)
    const unified = await saveUnifiedGroupChanges({
      unifiedGroup,
      isUnifiedCreate: isUnifiedMode && !group,
      name: effectiveName,
      selectedPeople,
      initialPeople,
      picked,
      savedKeys,
      order,
      allBots,
      mentionableByBotId
    })
    if (unified.handled) {
      if (!unified.error) {
        return onClose()
      }
      setError(unified.error)
      return setSaving(false)
    }
    const legacy = await saveLegacyBotGroupChanges({
      group,
      canMix,
      name: effectiveName,
      order,
      picked,
      pickHosts,
      allBots,
      speaking
    })
    if (legacy.error) {
      setError(legacy.error)
      return setSaving(false)
    }
    onClose()
    if (!group && legacy.saved) {
      openCreatedGroup(legacy.saved)
    }
  }
  const runUnifiedNotice = (action: Promise<string | null>) =>
    void action.then((e) => (e ? setError(e) : undefined))
  return (
    <Dialog open onOpenChange={(open) => (!open && !saving ? onClose() : undefined)}>
      <DialogContent
        scrollable
        density="compact"
        className="w-[calc(100%-2rem)] max-w-md grid-rows-[auto_auto_auto_minmax(3.5rem,1fr)] sm:max-w-md"
      >
        <DialogHeader className="shrink-0 text-left">
          <DialogTitle size="compact" className="mr-6">
            {isEditing
              ? t('bots.groups.manageMembers', 'Manage members')
              : t('bots.groups.newGroup', 'New group')}
          </DialogTitle>
          <DialogDescription className="sr-only">
            {t('bots.groups.dialogDescription', 'Bots in a group share one room.')}
          </DialogDescription>
        </DialogHeader>
        <BotGroupNameBar
          picked={[...picked, ...groupMosaicBots(otherInvitedBots, [])]}
          peopleTiles={pickedPeopleTiles}
          imageUrl={unifiedGroup?.groupAvatarAsset}
          name={name}
          suggestion={suggestion}
          isEditing={isEditing}
          onNameChange={setName}
          onSubmit={() => void save()}
        />
        <div className="contents">
          <div className="-mb-1.5 grid gap-1.5">
            {showFilter ? (
              <BotPickFilter
                value={query}
                onChange={setQuery}
                onFocus={group ? undefined : () => setFilterUsed(true)}
                compact
              />
            ) : null}
            <div className="flex items-center justify-between gap-2 px-0.5">
              <Label id="bot-group-members" variant="dialog-muted">
                {t('bots.groups.members', 'Members')}
              </Label>
              <span className="text-2xs text-muted-foreground tabular-nums">
                {selected.length + selectedPeople.length > 0
                  ? t('bots.groups.picked', '{{count}} picked', {
                      count: selected.length + selectedPeople.length
                    })
                  : null}
              </span>
            </div>
          </div>
          <BotPickRows role="group" labelledBy="bot-group-members">
            <UnifiedGroupPeoplePicker
              contacts={contacts}
              selectedPeople={selectedPeople}
              unifiedGroup={unifiedGroup}
              selfAccountId={selfAccountId}
              saving={saving}
              onTogglePerson={togglePerson}
              onCopyInvite={onCopyInvite}
            />
            {unifiedGroup ? (
              <UnifiedGroupOtherBotsList bots={otherInvitedBots} members={unifiedGroup.members} />
            ) : null}
            {contacts.length > 0 || unifiedGroup ? (
              <div className="px-2 py-0.5 text-2xs font-semibold text-muted-foreground">
                {unifiedGroup
                  ? t('bots.groups.bringABotSection', 'Bring a bot')
                  : t('bots.groups.botsSection', 'Bots')}
              </div>
            ) : null}
            <BotGroupFilterStatus
              show={!group && showFilter}
              query={query}
              bots={cloudRoster && directory?.previewEnrollment ? allBots : offeredBots}
            />
            <div className="flex flex-col gap-1">
              {shownByHost
                ? [...shownByHost].map(([hostId, bots]) => (
                    <BotGroupMemberHostGroup
                      key={hostId}
                      hostId={hostId}
                      showLabel={manyHosts}
                      renderMembers={(hostLabel) => bots.map((bot) => renderMember(bot, hostLabel))}
                    />
                  ))
                : shownBots.map((bot) => renderMember(bot))}
              {cloudRoster ? (
                <PreviewGroupBotAvailability
                  query={query}
                  offered={offeredBots}
                  invited={otherInvitedBots}
                />
              ) : null}
            </div>
          </BotPickRows>
          {!group &&
          directory &&
          chatSnapshot.status === 'ready' &&
          !(peopleSnapshot.kind !== 'off' && peopleSnapshot.devicePendingReview) ? (
            <GroupBotAvailability
              directory={directory}
              accountId={chatSnapshot.accountId}
              bots={allBots}
            >
              {cloudRoster && directory.previewEnrollment ? (
                <GroupBotDirectoryNotice directory={directory} empty={allBots.length === 0} />
              ) : null}
            </GroupBotAvailability>
          ) : cloudRoster ? (
            <GroupBotDirectoryNotice
              directory={directory ?? null}
              devicePending={peopleSnapshot.kind !== 'off' && peopleSnapshot.devicePendingReview}
              empty={allBots.length === 0}
            />
          ) : null}
          {shownBots.some(elsewhere) ? (
            <p id="bot-group-same-computer" className="mt-1.5 text-xs text-muted-foreground">
              {canMix
                ? t(
                    'bots.groups.pairedComputersOnly',
                    'Groups can add bots only from paired computers.'
                  )
                : t('bots.groups.sameComputer', 'Bots in a group must be on the same computer.')}
            </p>
          ) : null}
        </div>
        {error ? (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}
        <BotGroupDialogFooter
          unifiedGroup={unifiedGroup}
          group={group}
          isEditing={isEditing}
          saving={saving}
          missing={missing}
          unchanged={unchanged}
          setSaving={setSaving}
          setError={setError}
          onDeleteGroup={onDeleteGroup}
          onSave={() => void save()}
          onClose={onClose}
        />
      </DialogContent>
    </Dialog>
  )
}
