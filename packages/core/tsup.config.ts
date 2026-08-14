import { defineConfig } from "tsup";

export default defineConfig({
    // Two entry points: the isomorphic state machine, and the machine handler
    // that wires it to the rollup device (the only one importing the Node-only
    // @cartesi/rollup). See the exports map in package.json.
    entry: ["src/index.ts", "src/rollup.ts"],
    format: ["cjs", "esm"],
    dts: true,
});
