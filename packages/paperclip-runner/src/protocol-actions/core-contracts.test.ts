import Ajv2020 from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";

import { GSAM_CORE_PROTOCOL_ACTIONS } from "./core.js";

describe("core GS Agentic Manager protocol action contracts", () => {
  const ajv = new Ajv2020({ allErrors: true, allowUnionTypes: true, strict: false });

  it("tells agents to batch independent questions into one card instead of asking them one by one", () => {
    const action = GSAM_CORE_PROTOCOL_ACTIONS.find(action => action.id === "request_human_input")!;
    const description = action.live!.descriptor.description;
    // Agents read "For one question at a time, ask only the next unanswered
    // question" as a rule and posted one card per independent input.
    expect(description).not.toContain("For one question at a time");
    expect(description).toContain("ask them together in one questions card");
    expect(description).toContain("only when it depends on an earlier answer");
    // A user who asks for one question at a time is still honored.
    expect(description).toContain("If the user asks for one question at a time, ask only the next unanswered question");
  });

  it.each(GSAM_CORE_PROTOCOL_ACTIONS.map((action) => [action.id, action] as const))(
    "%s has immutable metadata and schema-valid examples",
    (operationId, action) => {
      expect(action.canonical.operationId).toBe(operationId);
      expect(action.canonical.placement).toBe("always_agent_tool");
      expect(action.examples.call.operationId).toBe(operationId);
      expect(action.examples.success.operationId).toBe(operationId);
      expect(Object.isFrozen(action)).toBe(true);
      expect(Object.isFrozen(action.canonical)).toBe(true);

      expect(action.live !== null || action.scenario !== null).toBe(true);

      if (action.live !== null) {
        expect(
          ajv.validate(action.live.descriptor.inputSchema, action.examples.call.input),
          JSON.stringify(ajv.errors),
        ).toBe(true);
        expect(
          ajv.validate(action.live.descriptor.outputSchema, action.examples.success.result),
          JSON.stringify(ajv.errors),
        ).toBe(true);
      }

      if (action.scenario !== null) {
        expect(action.scenario.successExample.operationId).toBe(operationId);
        const scenarioProperties = action.scenario.descriptor.inputSchema.properties ?? {};
        const callEntries = Object.entries(action.examples.call.input);
        const outOfBandKeys = callEntries
          .map(([key]) => key)
          .filter((key) => !(key in scenarioProperties));
        // Scenario mutation idempotency is carried by the invocation envelope,
        // not the operation input. No other example field may be omitted.
        expect(outOfBandKeys).toEqual(
          "idempotencyKey" in action.examples.call.input ? ["idempotencyKey"] : [],
        );
        const scenarioInput = Object.fromEntries(
          callEntries.filter(([key]) => key !== "idempotencyKey"),
        );
        expect(
          ajv.validate(action.scenario.descriptor.inputSchema, scenarioInput),
          JSON.stringify(ajv.errors),
        ).toBe(true);
        expect(
          ajv.validate(
            action.scenario.descriptor.outputSchema,
            action.scenario.successExample,
          ),
          JSON.stringify(ajv.errors),
        ).toBe(true);
      }
    },
  );
});
