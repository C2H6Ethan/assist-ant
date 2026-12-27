import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["node_modules/", "coverage/"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["scripts/**/*.mjs", "tools/**/*.mjs"],
    languageOptions: { globals: { process: "readonly", console: "readonly", fetch: "readonly", URL: "readonly" } },
  },
  {
    // Code the model can reach through tools: it may propose a write but never
    // confirm or execute one (ADR 0003). It gets only the narrow `Proposer`.
    files: ["src/tools/**/*.ts", "src/agent/**/*.ts", "src/connectors/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/executor", "**/executor/**"],
              message: "Tool-reachable code must not import from src/executor (ADR 0003).",
            },
            {
              group: ["**/confirm/confirmation", "**/confirm/confirmation.ts"],
              message: "Tool-reachable code may import only the Proposer from src/confirm/proposer.ts (ADR 0003).",
            },
          ],
        },
      ],
    },
  },
);
