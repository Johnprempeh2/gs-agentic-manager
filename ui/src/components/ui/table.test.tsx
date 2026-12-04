// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./table";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  flushSync(() => root.unmount());
  container.remove();
});

function renderTable(props: { className?: string; containerClassName?: string } = {}) {
  flushSync(() =>
    root.render(
      <Table aria-label="Demo" {...props}>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>Row</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    ),
  );
  return {
    frame: container.querySelector<HTMLElement>('[data-slot="table-container"]')!,
    table: container.querySelector<HTMLTableElement>("table")!,
  };
}

it("wraps the table in a sideways-scrolling container (GRE-7250)", () => {
  const { frame, table } = renderTable();
  expect(frame.className).toContain("overflow-x-auto");
  expect(frame.contains(table)).toBe(true);
  expect(table.className).toContain("w-full");
});

it("puts the frame classes on the container and table classes on the table", () => {
  const { frame, table } = renderTable({
    containerClassName: "rounded-lg border border-border",
    className: "table-fixed min-w-(--sz-40rem)",
  });
  expect(frame.className).toContain("rounded-lg");
  expect(frame.className).toContain("overflow-x-auto");
  expect(table.className).toContain("table-fixed");
  expect(table.className).toContain("min-w-(--sz-40rem)");
  expect(table.className).not.toContain("rounded-lg");
});

it("passes native table attributes through to the <table>", () => {
  const { table } = renderTable();
  expect(table.getAttribute("aria-label")).toBe("Demo");
  expect(table.querySelector("thead")?.getAttribute("data-slot")).toBe("table-header");
  expect(table.querySelector("th")?.getAttribute("data-slot")).toBe("table-head");
  expect(table.querySelector("td")?.getAttribute("data-slot")).toBe("table-cell");
});
