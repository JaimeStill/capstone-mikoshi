// The client's build (mise run build): the entry, theme, and page modules into dist/, with the
// manifest go-web-sdk's NewClient renders the shell from, and what the build was made from
// (scripts/built-from.ts).
// See README.md

import { defineConfig } from "vite";
import { standardCssModules } from "vite-plugin-standard-css-modules";

import { builtFrom } from "./scripts/built-from.ts";

export default defineConfig({
  base: "./",
  publicDir: false,
  plugins: [
    standardCssModules({
      include: ["**/node_modules/@standards-lab/**/*.js", "**/src/components/**/*.ts"],
      outputMode: "CSSStyleSheet",
    }),
    builtFrom(),
  ],
  build: {
    outDir: "dist",
    manifest: true,
    target: "es2024",
    rolldownOptions: {
      input: { main: "src/main.ts", theme: "src/theme.ts", page: "src/page.ts" },
      output: { strictExecutionOrder: true },
    },
  },
});
