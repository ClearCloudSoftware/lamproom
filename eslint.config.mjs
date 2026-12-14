import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Notes, mockups and the old reference code, not the app.
    "docs/**",
    // Lamproom's data and runs folders (installed skills bring their own code), and worktrees with their own builds.
    "data/**",
    "runs/**",
    ".claude/**",
  ]),
  // A parameter a port's signature needs but an implementation ignores starts with an underscore.
  { rules: { "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_" }] } },
  // CommonJS on purpose: relay.cjs runs with plain node inside a box.
  { files: ["**/*.cjs"], rules: { "@typescript-eslint/no-require-imports": "off" } },
]);

export default eslintConfig;
