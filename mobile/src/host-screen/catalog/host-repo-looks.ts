import { useState } from 'react'
import type { SectionRepo } from '../../worktree/workspace-list/workspace-list-types'
import { sectionRepoColor } from '../../worktree/repositories/workspace-filter-repos'
import { readMobileRepoIcon, type MobileHostRepoIcon } from '../host-screen-reply-schema'
import {
  explicitRepoMarkColor,
  type RepoMarkPicture
} from '../../../../src/shared/repository/appearance/repo-mark-appearance'

type RepoLookIcon = MobileHostRepoIcon | RepoMarkPicture
export type RepoLook = { color: string; icon: RepoLookIcon | null }

function repoLookIcon(repo: SectionRepo): RepoLookIcon | null {
  return (
    readMobileRepoIcon(repo.repoIcon) ??
    (repo.picture
      ? { ...repo.picture, type: 'picture', background: explicitRepoMarkColor(repo.badgeColor) }
      : null)
  )
}

function buildRepoLookById(
  repoById: ReadonlyMap<string, SectionRepo>
): ReadonlyMap<string, RepoLook> {
  return new Map(
    [...repoById].map(([id, repo]) => [
      id,
      { color: sectionRepoColor(repo), icon: repoLookIcon(repo) }
    ])
  )
}

// The fields the icon renders from; an unchanged data URL is the same string instance, so this stays cheap.
function sameIcon(a: RepoLookIcon | null, b: RepoLookIcon | null): boolean {
  if (a === null || b === null) {
    return a === b
  }
  if (a.type === 'lucide') {
    return b.type === 'lucide' && a.name === b.name
  }
  if (a.type === 'emoji') {
    return b.type === 'emoji' && a.emoji === b.emoji
  }
  if (a.type === 'letters') {
    return b.type === 'letters' && a.text === b.text
  }
  if (a.type === 'picture') {
    return (
      b.type === 'picture' &&
      a.seed === b.seed &&
      a.icon === b.icon &&
      a.background === b.background
    )
  }
  return b.type === 'image' && a.src === b.src && a.label === b.label
}

function sameLooks(a: ReadonlyMap<string, RepoLook>, b: ReadonlyMap<string, RepoLook>): boolean {
  if (a.size !== b.size) {
    return false
  }
  for (const [id, look] of b) {
    const held = a.get(id)
    if (!held || held.color !== look.color || !sameIcon(held.icon, look.icon)) {
      return false
    }
  }
  return true
}

/**
 * Each repo's colour and icon, keeping the same map until one of them changes. The repo map is rebuilt on
 * every row poll (it adds stand-ins for rows' unknown repos), and a new look map would redraw every row and header.
 */
export function useRepoLookById(
  repoById: ReadonlyMap<string, SectionRepo>
): ReadonlyMap<string, RepoLook> {
  const [looks, setLooks] = useState(() => buildRepoLookById(repoById))
  const [lookedAt, setLookedAt] = useState(repoById)
  if (lookedAt !== repoById) {
    setLookedAt(repoById)
    const next = buildRepoLookById(repoById)
    if (!sameLooks(looks, next)) {
      setLooks(next)
    }
  }
  return looks
}
