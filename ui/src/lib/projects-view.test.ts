// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import { PROJECTS_VIEW_STORAGE_KEY, projectOpenTasksLabel, readProjectsView, writeProjectsView } from "./projects-view";

describe("projects view preference", () => {
  afterEach(() => {
    window.localStorage.clear();
  });

  it("defaults to tiles and ignores unknown values", () => {
    expect(readProjectsView()).toBe("tiles");
    window.localStorage.setItem(PROJECTS_VIEW_STORAGE_KEY, "board");
    expect(readProjectsView()).toBe("tiles");
  });

  it("round-trips the list choice", () => {
    writeProjectsView("list");
    expect(readProjectsView()).toBe("list");
    writeProjectsView("tiles");
    expect(readProjectsView()).toBe("tiles");
  });
});

describe("projectOpenTasksLabel", () => {
  it("counts open tasks when the list says how many are done", () => {
    expect(projectOpenTasksLabel({ taskCount: 6, doneTaskCount: 2 })).toBe("4 open");
    expect(projectOpenTasksLabel({ taskCount: 3, doneTaskCount: 3 })).toBe("All done");
  });

  it("falls back to the total or an empty label", () => {
    expect(projectOpenTasksLabel({ taskCount: 1 })).toBe("1 task");
    expect(projectOpenTasksLabel({ taskCount: 12 })).toBe("12 tasks");
    expect(projectOpenTasksLabel({})).toBe("No tasks yet");
  });
});
