import { ESLint } from "eslint";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "..");
const eslint = new ESLint({ cwd: root, overrideConfigFile: join(root, "eslint.config.mjs") });

async function lint(code: string, file: string) {
  const [result] = await eslint.lintText(code, { filePath: join(root, file) });
  return result!.messages.filter((m) => m.ruleId === "no-restricted-imports");
}

describe("tools must not import the executor (ADR 0003)", () => {
  const bad = [
    'import { newActionId } from "../executor/action-id.ts";\nexport const x = newActionId;\n',
    'import { newActionId } from "../../src/executor/action-id.ts";\nexport const x = newActionId;\n',
    'import * as e from "../executor/index.ts";\nexport const x = e;\n',
  ];
  for (const code of bad) {
    it(`rejects: ${code.split("\n")[0]}`, async () => {
      expect(await lint(code, "src/tools/fixture.ts")).toHaveLength(1);
    });
  }

  it("rejects the import in a nested tools folder", async () => {
    const code = 'import { newActionId } from "../../executor/action-id.ts";\nexport const x = newActionId;\n';
    expect(await lint(code, "src/tools/arr/fixture.ts")).toHaveLength(1);
  });

  it("allows the same import outside src/tools", async () => {
    const code = 'import { newActionId } from "../executor/action-id.ts";\nexport const x = newActionId;\n';
    expect(await lint(code, "src/core/fixture.ts")).toHaveLength(0);
  });

  it("allows other imports in src/tools", async () => {
    const code = 'import { isOwner } from "../core/owner.ts";\nexport const x = isOwner;\n';
    expect(await lint(code, "src/tools/fixture.ts")).toHaveLength(0);
  });
});
