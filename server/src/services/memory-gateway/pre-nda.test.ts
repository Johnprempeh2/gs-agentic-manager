import { describe, expect, it } from "vitest";
import { namesMentioned } from "./pre-nda.js";

describe("pre-NDA client names (1 Jan 2027)", () => {
  it("finds whole names, any case and spacing, and skips very short ones", () => {
    expect(namesMentioned("Call with NORTHWIND  traders on Friday", ["Northwind Traders", "Fab", "AB"])).toEqual(["Northwind Traders"]);
    expect(namesMentioned("Northwinds of change", ["Northwind"])).toEqual([]);
    expect(namesMentioned("Prices (v2) agreed", ["Prices (v2)"])).toEqual(["Prices (v2)"]);
  });
});
