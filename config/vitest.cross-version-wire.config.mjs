import { defineConfig } from 'vitest/config'
import { CROSS_VERSION_WIRE_DIR } from './scripts/ci/unit-selection/dependency-graph/ci-unit-files.mjs'

export default defineConfig({
  test: {
    name: 'cross-version-wire',
    environment: 'node',
    include: [`${CROSS_VERSION_WIRE_DIR}**/*.unit.test.ts`],
    env: { KNOTPORT_BACKGROUND_LAUNCH: '1' }
  }
})
