import { defineConfig, minimal2023Preset as preset } from "@vite-pwa/assets-generator/config";

// Icons from public/logo.svg. Android (maskable) and iOS icons get a full dark
// background so no white corners show when the OS rounds or masks them.
const dark = { background: "#151413" };

export default defineConfig({
  headLinkOptions: { preset: "2023" },
  preset: {
    ...preset,
    maskable: { ...preset.maskable, padding: 0.24, resizeOptions: dark },
    apple: { ...preset.apple, padding: 0.24, resizeOptions: dark },
  },
  images: ["public/logo.svg"],
});
