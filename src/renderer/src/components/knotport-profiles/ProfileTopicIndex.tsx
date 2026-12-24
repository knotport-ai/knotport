import { useTranslate } from '@/i18n/use-translate'
import type {
  ProfileTopicCategory,
  ProfileTopicGroup
} from '../../../../shared/knotport-profiles/local-profile-card'

export function groupProfileTopics(
  groups: readonly ProfileTopicGroup[],
  focusAreas: readonly string[]
) {
  const known = new Set<string>()
  function labels(category: ProfileTopicCategory): string[] {
    const items = new Map<string, string>()
    for (const group of groups) {
      if (group.category !== category) {
        continue
      }
      const label = group.label.trim()
      const key = label.toLowerCase()
      if (!label || items.has(key) || (category === 'interests' && known.has(key))) {
        continue
      }
      known.add(key)
      items.set(key, label)
    }
    return [...items.values()]
  }

  const work = labels('working_on')
  const interests = labels('interests')
  const help = labels('can_help')
  const requests = labels('looking_for')
  const earlier = labels('earlier')
  // Reserve private and secondary labels too, so a focus area cannot republish an earlier topic.
  const hasWork = work.length > 0
  for (const area of focusAreas) {
    const label = area.trim()
    const key = label.toLowerCase()
    if (!label || known.has(key)) {
      continue
    }
    known.add(key)
    if (hasWork) {
      interests.push(label)
    } else {
      work.push(label)
    }
  }
  return { work, hasWork, interests, help, requests, earlier }
}

function ProfileList({
  title,
  items,
  section
}: {
  title: string
  items: readonly string[]
  section: ProfileTopicCategory | 'working_style'
}): React.JSX.Element | null {
  if (!items.length) {
    return null
  }
  return (
    <section aria-label={title} data-profile-topic-section={section}>
      <h3>{title}</h3>
      <ul>
        {items.map((label) => (
          <li key={label}>{label}</li>
        ))}
      </ul>
    </section>
  )
}

export function ProfileTopicIndex({
  topics,
  workingStyle,
  showPrivateEvidence
}: {
  topics: ReturnType<typeof groupProfileTopics>
  workingStyle: readonly string[]
  showPrivateEvidence: boolean
}): React.JSX.Element | null {
  const t = useTranslate()
  const { work, hasWork, interests, help, requests, earlier } = topics
  const style = workingStyle.filter((note) => note.trim())
  const hasLead = work.length > 0 || style.length > 0
  const hasIndex =
    interests.length > 0 ||
    help.length > 0 ||
    requests.length > 0 ||
    (showPrivateEvidence && earlier.length > 0)
  if (!hasLead && !hasIndex) {
    return null
  }

  return (
    <div className="profile-topic-index" data-two-columns={hasLead && hasIndex ? '' : undefined}>
      {hasLead ? (
        <div>
          <ProfileList
            title={
              hasWork
                ? t('settings.profileCard.workingOnHeading', 'Working on')
                : t('settings.profileCard.nowHeading', 'Now')
            }
            items={work}
            section="working_on"
          />
          <ProfileList
            title={t('settings.profileCard.collaborationStyleHeading', 'Collaboration style')}
            items={style}
            section="working_style"
          />
        </div>
      ) : null}
      {hasIndex ? (
        <div>
          <ProfileList
            title={t('settings.profileCard.interestsHeading', 'Interests')}
            items={interests}
            section="interests"
          />
          <ProfileList
            title={t('settings.profileCard.canHelpHeading', 'Can help')}
            items={help}
            section="can_help"
          />
          <ProfileList
            title={t('settings.profileCard.lookingForHeading', 'Looking for')}
            items={requests}
            section="looking_for"
          />
          {showPrivateEvidence ? (
            <ProfileList
              title={t('settings.profileCard.earlierHeading', 'Earlier')}
              items={earlier}
              section="earlier"
            />
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
