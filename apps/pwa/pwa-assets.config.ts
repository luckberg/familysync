import { defineConfig, minimal2023Preset } from '@vite-pwa/assets-generator/config';

export default defineConfig({
  preset: {
    ...minimal2023Preset,
  },
  images: ['public/logo.svg'],
  // Do NOT set overrideManifestIcons: true — the manifest is maintained by hand
  // in vite.config.ts (plan 17-04); auto-override would stomp the explicit entries.
});
