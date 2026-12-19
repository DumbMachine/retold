import { defineConfig } from "vite-plus";

// HELLO_PACK_EXE=1 packs one CommonJS chunk for the Node single-executable.
// Node 25.7+ can finish that step inside `vp pack` (`exe`). This repo's Node 24
// LTS only embeds CommonJS, so scripts/build-exe.mjs injects the chunk itself.
const packExecutable = process.env.HELLO_PACK_EXE === "1";

export default defineConfig({
  pack: {
    entry: ["src/bin.ts"],
    format: packExecutable ? "cjs" : "esm",
    outDir: packExecutable ? "dist-exe" : "dist",
    clean: true,
    sourcemap: !packExecutable,
    // The published bundle and the single-executable cannot rely on node_modules.
    deps: {
      alwaysBundle: () => true,
      onlyBundle: false,
    },
    ...(packExecutable
      ? { outputOptions: { codeSplitting: false } }
      : { banner: { js: "#!/usr/bin/env node\n" } }),
  },
});
