import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir:'./tests/browser', timeout:60000, workers:1,
  use:{baseURL: process.env.OPENWAVES_TEST_URL || 'http://localhost:8787', channel:process.env.OPENWAVES_BROWSER_CHANNEL || undefined, headless:true, screenshot:'off',trace:'off',actionTimeout:10000,navigationTimeout:15000},
})
