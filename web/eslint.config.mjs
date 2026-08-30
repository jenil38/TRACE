import { FlatCompat } from "@eslint/eslintrc";

const compat = new FlatCompat({ baseDirectory: import.meta.dirname });

/**
 * Next's recommended rules plus the TypeScript pass, with one local override:
 * an argument or binding prefixed with an underscore is how this codebase marks
 * something that exists to satisfy a signature and is deliberately unused.
 *
 * `react-hooks/exhaustive-deps` stays on. It is the rule most likely to catch a
 * genuine stale-closure bug in this app, and the places that legitimately need
 * a partial dependency list carry a scoped disable with the reason.
 */
const config = [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    ignores: [".next/**", "node_modules/**", "next-env.d.ts"],
  },
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
];

export default config;
