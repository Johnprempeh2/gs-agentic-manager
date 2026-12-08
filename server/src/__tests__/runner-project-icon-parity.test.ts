import { PROJECT_ICON_NAMES } from "@greatstone/shared";
import { paperclipSemanticAction } from "@greatstone/paperclip-runner";
import Ajv2020 from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";

// The runner's standalone boundary keeps it from importing @greatstone/shared,
// so the parity check between its create_project tool and the project API
// lives here, where both packages are dependencies.
describe("runner create_project icon parity", () => {
  it("advertises exactly the icons the project API accepts", () => {
    const schema = paperclipSemanticAction("create_project")!.inputSchema;
    expect(schema).toMatchObject({ properties: { icon: { enum: [...PROJECT_ICON_NAMES, null] } } });

    const validate = new Ajv2020({ allErrors: true, allowUnionTypes: true, strict: true }).compile(schema);
    const input = { name: "Onboarding", idempotencyKey: "onboarding" };
    for (const icon of [...PROJECT_ICON_NAMES, null]) expect(validate({ ...input, icon }), String(icon)).toBe(true);
    expect(validate({ ...input, icon: "users" })).toBe(false);
  });
});
