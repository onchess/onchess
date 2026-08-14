import { defineConfig } from "tsdown";

export default defineConfig({
    // Two entry points: the isomorphic state machine, and the machine handler
    // that wires it to the rollup device (the only one importing the Node-only
    // @cartesi/rollup). See the exports map in package.json.
    entry: ["src/index.ts", "src/rollup.ts"],
    format: ["cjs", "esm"],
    dts: true,

    // The package is `"type": "module"`, so plain `.js` is already ESM: keep
    // `dist/index.js` / `dist/index.d.ts` for it (what the exports map points
    // at) and give the CommonJS build the explicit extensions. tsdown would
    // otherwise emit `.mjs`/`.d.mts` for the ESM half.
    outExtensions: ({ format }) =>
        format === "cjs"
            ? { js: ".cjs", dts: ".d.cts" }
            : { js: ".js", dts: ".d.ts" },

    // `src/index.ts` exports the chess slice as default alongside the named
    // exports; without this rolldown warns that CommonJS consumers reach it
    // through `.default`, which is exactly the interop we want.
    outputOptions: { exports: "named" },
});
