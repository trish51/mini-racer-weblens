import { defineConfig } from "vite";

// base './' = every asset path is relative (required by Web Lenses; absolute paths = blank screen)
export default defineConfig({
  base: "./",
  build: {
    outDir: "dist",
    assetsInlineLimit: 0, // keep index.html thin (1 MB limit)
    target: "es2020",
  },
});
