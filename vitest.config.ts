import { defineConfig } from 'vitest/config'
export default defineConfig({ test: { include:['tests/player-activity.test.ts', 'tests/worker*.test.ts', 'tests/worker*/**/*.test.ts', 'worker/**/*.test.ts'], testTimeout:30000, hookTimeout:60000 } })
