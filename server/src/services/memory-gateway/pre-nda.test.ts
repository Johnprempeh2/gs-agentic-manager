import { describe, expect, it } from "vitest";
import { namesMentioned, ownNames } from "./pre-nda.js";

describe("pre-NDA client names (1 Jan 2027)", () => {
  it("finds whole names, any case and spacing, and skips very short ones", () => {
    expect(namesMentioned("Call with NORTHWIND  traders on Friday", ["Northwind Traders", "Fab", "AB"])).toEqual(["Northwind Traders"]);
    expect(namesMentioned("Northwinds of change", ["Northwind"])).toEqual([]);
    expect(namesMentioned("Prices (v2) agreed", ["Prices (v2)"])).toEqual(["Prices (v2)"]);
  });

  it("does not find a one-word client name used as an ordinary word (2 Jan 2027)", () => {
    const note = "GSAM leadership must be able to control which projects people can see";
    expect(namesMentioned(note, ["Leadership", "Projects", "People"])).toEqual([]);
    expect(namesMentioned("Met Projects on Friday", ["Projects"])).toEqual(["Projects"]);
    expect(namesMentioned("Call with northwind traders", ["Northwind Traders"])).toEqual(["Northwind Traders"]);
    expect(namesMentioned("Send 3M the draft", ["3M"])).toEqual([]);
    expect(namesMentioned("Send 3Mx the draft", ["3Mx"])).toEqual(["3Mx"]);
  });

  it("never counts the company's own names as a client", () => {
    const own = ownNames({ name: "Greatstone International", issuePrefix: "GRE" });
    for (const name of ["GSAM", "Greatstone", "greatstone international", "GRE"]) expect(own.has(name.toLowerCase())).toBe(true);
    expect(own.has("northwind")).toBe(false);
  });
});
