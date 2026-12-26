import { defineConfig } from '@playwright/test'

// Aparte de los tests: graba el video de la Guía (npm run video:guia).
export default defineConfig({
  testDir: 'tests/video',
  timeout: 300000,
  workers: 1,
  reporter: 'line',
  outputDir: 'test-results/video'
})
