import { SkillShareDialog } from './sharing/SkillShareDialog'
import type { DiscoveredSkill } from '../../../../shared/skills/discovery/skills'

export function SkillsPageDialogs({
  shareSkills,
  onCloseShare
}: {
  shareSkills: DiscoveredSkill[]
  onCloseShare: () => void
}): React.JSX.Element {
  return (
    <SkillShareDialog
      skills={shareSkills}
      open={shareSkills.length > 0}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          onCloseShare()
        }
      }}
    />
  )
}
