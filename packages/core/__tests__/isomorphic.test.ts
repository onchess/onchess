import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// The main entry of the package is the state machine, which runs both inside
// the Cartesi Machine and in the browser, so nothing it reaches may be
// Node-only. `@cartesi/rollup` in particular is a native addon: only the
// `@onchess/core/rollup` entry — which the backend imports and the frontend
// does not — may name it, in its declarations as well as at runtime. Today
// core uses it for types alone, so the leak this guards against is a type-level
// one, and it would surface as a frontend that cannot typecheck without a
// native module installed.
//
// Checking the built artifacts rather than the sources catches it wherever it
// creeps in, including through a transitively imported module.

const dist = (file: string) =>
    resolve(dirname(fileURLToPath(import.meta.url)), "..", "dist", file);

const read = (path: string): string => {
    try {
        return readFileSync(path, "utf8");
    } catch {
        throw new Error(`${path} not found — run \`bun run build\` first`);
    }
};

/** Module specifiers a file imports or requires. */
const specifiers = (code: string): string[] =>
    [...code.matchAll(/(?:\bfrom|\brequire\()\s*["']([^"']+)["']/g)].map(
        (match) => match[1],
    );

/** Declarations import their siblings by the runtime name of the chunk. */
const asDeclaration = (path: string) =>
    path.replace(/\.js$/, ".d.ts").replace(/\.cjs$/, ".d.cts");

/**
 * Every package an entry point ends up naming, following the relative chunks
 * code splitting produces.
 */
const packagesOf = (entry: string): string[] => {
    const declarations = entry.includes(".d.");
    const packages = new Set<string>();
    const seen = new Set<string>();
    const queue = [dist(entry)];

    for (let file = queue.pop(); file; file = queue.pop()) {
        if (seen.has(file)) continue;
        seen.add(file);

        for (const specifier of specifiers(read(file))) {
            if (!specifier.startsWith(".")) {
                packages.add(specifier);
                continue;
            }
            const sibling = resolve(dirname(file), specifier);
            queue.push(declarations ? asDeclaration(sibling) : sibling);
        }
    }

    return [...packages];
};

describe("the main entry is isomorphic", () => {
    for (const entry of ["index.js", "index.cjs"]) {
        it(`${entry} imports no node-only package`, () => {
            const packages = packagesOf(entry);
            expect(packages).not.toContain("@cartesi/rollup");
            expect(packages.filter((p) => p.startsWith("node:"))).toEqual([]);
        });
    }

    for (const entry of ["index.d.ts", "index.d.cts"]) {
        it(`${entry} types against no node-only package`, () => {
            expect(packagesOf(entry)).not.toContain("@cartesi/rollup");
        });
    }

    it("the rollup entry is where the device is named", () => {
        expect(packagesOf("rollup.d.ts")).toContain("@cartesi/rollup");
    });
});
