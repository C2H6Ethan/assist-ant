import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["node_modules/", "coverage/"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["scripts/**/*.mjs"],
    languageOptions: { globals: { process: "readonly", console: "readonly" } },
  },
  {
    // Tools are called by the model. The executor does the writes after a
    // confirmation. A tool must never be able to reach it (ADR 0003).
    files: ["src/tools/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["**/executor", "**/executor/**"],
              message: "src/tools must not import from src/executor (ADR 0003).",
            },
          ],
        },
      ],
    },
  },
);
