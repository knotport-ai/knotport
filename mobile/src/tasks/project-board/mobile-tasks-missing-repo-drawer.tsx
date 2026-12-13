import { View, Text } from 'react-native'
import { Copy, ExternalLink, FolderOpen, GitBranch } from 'lucide-react-native'
import type { ConnectionPresentationModel } from '../screen-state/use-mobile-tasks-connection-presentation'
import { BottomDrawer } from '../../components/bottom-drawer/BottomDrawer'
import { LIST_LEADING_INSET, ListGroup, ListRow } from '../../components/list/ListGroup'
import { SheetHeader } from '../../components/nav-bar/SheetHeader'
import { openExternalLink } from '../../platform/external-links/external-link'
import {
  AddProjectView,
  addProjectViewBusy,
  addProjectViewFills
} from '../../project-admission/AddProjectView'
import { TASK_SECONDARY_DRAWER_Z_INDEX } from '../task-list/mobile-tasks-options'
import type { MobileTasksAddProject } from './use-mobile-tasks-add-project'

// "Repository not in Knotport" for a GitHub Project item: clone it or pick its folder, as views of this one drawer.
export function renderMobileTasksProjectMissingRepoDrawer(
  model: ConnectionPresentationModel,
  addProject: MobileTasksAddProject
) {
  const {
    colors,
    styles,
    t,
    copiedLinkKey,
    copyTextToClipboard,
    projectRepoNotInKnotport,
    setProjectRepoNotInKnotport,
    taskUiReady
  } = model
  // Only an item whose repository is known can be cloned or matched to a folder; older hosts can't add one.
  const addHere = projectRepoNotInKnotport?.row ? addProject.hostLabel : null
  const adding = addProject.flow.page !== null
  const fills = addProjectViewFills(addProject.flow.page)
  return (
    <BottomDrawer
      visible={taskUiReady && (projectRepoNotInKnotport != null || adding)}
      onClose={() => {
        setProjectRepoNotInKnotport(null)
        if (adding) {
          addProject.flow.exit()
        }
      }}
      // Layer above the project detail rendered later in the shared host.
      zIndex={TASK_SECONDARY_DRAWER_Z_INDEX}
      // Clone and Choose its folder are this drawer's own views, never a sheet over it.
      dismissible={!addProjectViewBusy(addProject.flow)}
      fillAvailable={fills}
      contentScrollable={!fills}
      dragContentToDismiss={!fills}
    >
      {adding ? (
        <AddProjectView flow={addProject.flow} />
      ) : projectRepoNotInKnotport ? (
        <View>
          {addHere ? (
            <>
              <SheetHeader
                title={t('tasks.projectDetailDrawer.notInKnotport', 'Not in Knotport')}
                subtitle={`${projectRepoNotInKnotport.owner}/${projectRepoNotInKnotport.repo}`}
              />
              <ListGroup separatorInset={LIST_LEADING_INSET}>
                <ListRow
                  key="clone"
                  title={t('tasks.projectDetailDrawer.cloneTo', 'Clone to {{host}}', {
                    host: addHere
                  })}
                  leading={<GitBranch size={16} color={colors.textPrimary} />}
                  onPress={() => addProject.start('clone')}
                />
                <ListRow
                  key="folder"
                  title={t('tasks.projectDetailDrawer.chooseItsFolder', 'Choose its folder…')}
                  leading={<FolderOpen size={16} color={colors.textPrimary} />}
                  onPress={() => addProject.start('folder')}
                />
              </ListGroup>
              <View style={styles.groupGap} />
            </>
          ) : (
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle}>
                {t(
                  'tasks.projectDetailDrawer.repositoryNotInKnotport',
                  'Repository not in Knotport'
                )}
              </Text>
              <Text style={styles.sheetSubtitle}>
                {t(
                  'tasks.projectDetailDrawer.addRepositoryFromDesktop',
                  '{{repository}} is not added to Knotport. Add this repository from the desktop app, then refresh mobile Tasks.',
                  {
                    repository: `${projectRepoNotInKnotport.owner}/${projectRepoNotInKnotport.repo}`
                  }
                )}
              </Text>
            </View>
          )}

          <ListGroup separatorInset={LIST_LEADING_INSET}>
            {projectRepoNotInKnotport.url ? (
              <ListRow
                key="open"
                title={t('tasks.projectDetailDrawer.openInGitHub', 'Open in GitHub')}
                leading={<ExternalLink size={16} color={colors.textPrimary} />}
                onPress={() => {
                  if (projectRepoNotInKnotport.url) {
                    void openExternalLink(projectRepoNotInKnotport.url)
                  }
                }}
              />
            ) : null}
            <ListRow
              key="copy"
              title={
                copiedLinkKey ===
                `project-repo:${projectRepoNotInKnotport.owner}/${projectRepoNotInKnotport.repo}`
                  ? t('common.copied', 'Copied')
                  : t('tasks.projectDetailDrawer.copyRepository', 'Copy repository')
              }
              leading={<Copy size={16} color={colors.textPrimary} />}
              onPress={() =>
                void copyTextToClipboard(
                  `project-repo:${projectRepoNotInKnotport.owner}/${projectRepoNotInKnotport.repo}`,
                  `${projectRepoNotInKnotport.owner}/${projectRepoNotInKnotport.repo}`
                )
              }
            />
          </ListGroup>
        </View>
      ) : null}
    </BottomDrawer>
  )
}
