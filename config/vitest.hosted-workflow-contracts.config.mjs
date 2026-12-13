import { defineConfig } from 'vitest/config'
import { HOSTED_WORKFLOW_UNIT_FILES } from './scripts/ci/unit-selection/dependency-graph/ci-unit-files.mjs'

export default defineConfig({
  test: {
    name: 'hosted-workflow-contracts',
    environment: 'node',
    include: HOSTED_WORKFLOW_UNIT_FILES,
    env: { KNOTPORT_BACKGROUND_LAUNCH: '1' }
  }
})
