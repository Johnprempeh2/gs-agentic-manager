// @vitest-environment jsdom
import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
// This path bypasses the vitest alias that points "./MarkdownEditor" imports at
// the implementation, so this file exercises the facade itself.
import { MarkdownEditor, type MarkdownEditorRef } from "../components/MarkdownEditor";

vi.mock("./MarkdownEditorImpl", async () => {
  const { forwardRef } = await import("react");
  return {
    MarkdownEditor: forwardRef<{ focus: () => void }, { value: string; className?: string }>(function Stub({ value }, ref) {
      if (typeof ref === "function") ref({ focus: () => undefined });
      else if (ref) ref.current = { focus: () => undefined };
      return <div data-testid="real-editor">{value}</div>;
    }),
  };
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

function mount(node: React.ReactNode) {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root!.render(node));
}

// Two animation frames (the facade waits for them) plus the mocked import.
async function settle() {
  for (let round = 0; round < 6; round += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
}

describe("MarkdownEditor facade", () => {
  it("shows a same-shaped placeholder until the editor code arrives, then the editor", async () => {
    mount(<MarkdownEditor value="hello" onChange={() => undefined} bordered className="composer-box" />);
    const placeholder = container!.querySelector("[data-testid=markdown-editor-loading]");
    expect(placeholder).not.toBeNull();
    expect(placeholder!.className).toContain("paperclip-mdxeditor-scope");
    expect(placeholder!.className).toContain("border");
    expect(placeholder!.className).toContain("composer-box");
    expect(container!.querySelector("[data-testid=real-editor]")).toBeNull();

    await settle();
    expect(container!.querySelector("[data-testid=markdown-editor-loading]")).toBeNull();
    expect(container!.querySelector("[data-testid=real-editor]")?.textContent).toBe("hello");
  });

  it("renders an editor mounted after the first load straight away, with its ref", async () => {
    const ref = createRef<MarkdownEditorRef>();
    mount(<MarkdownEditor ref={ref} value="second" onChange={() => undefined} />);
    expect(container!.querySelector("[data-testid=markdown-editor-loading]")).toBeNull();
    expect(container!.querySelector("[data-testid=real-editor]")?.textContent).toBe("second");
    expect(ref.current?.focus).toBeTypeOf("function");
  });
});
