import { forwardRef, lazy, Suspense, useEffect, useState } from "react";
import { cn } from "../lib/utils";
import type { MarkdownEditorProps, MarkdownEditorRef } from "./MarkdownEditorImpl";

export type { MarkdownEditorProps, MarkdownEditorRef, MentionOption } from "./MarkdownEditorImpl";

type MarkdownEditorModule = typeof import("./MarkdownEditorImpl");

let loadedModule: MarkdownEditorModule | undefined;
let pending: Promise<unknown> | null = null;

/**
 * The rich editor (MDXEditor, with Lexical and CodeMirror inside) is about a
 * third of the task page's code. Importing it statically made every cold task
 * open download and evaluate it before the thread could paint (GRE-8192). It
 * now arrives the first time an editor is on screen; the thread paints first.
 */
const loadMarkdownEditor = () =>
  import("./MarkdownEditorImpl").then((module) => (loadedModule = module));

const LazyMarkdownEditor = lazy(() =>
  loadMarkdownEditor().then((module) => ({ default: module.MarkdownEditor })),
);

/**
 * Fetch and evaluate the editor ahead of a composer appearing. Lists call this
 * once they have painted, so a task opened from a list gets its editor at once.
 */
export function preloadMarkdownEditor(): void {
  if (import.meta.env.MODE === "test") return;
  pending ??= loadMarkdownEditor().catch(() => {
    // A failed preload is retried by the editor itself when it mounts.
    pending = null;
  });
}

/**
 * Same box as the editor's root and empty content area, so the composer does
 * not change height when the editor arrives.
 */
function MarkdownEditorPlaceholder({ bordered, className }: Pick<MarkdownEditorProps, "bordered" | "className">) {
  return (
    <div
      className={cn(
        "relative paperclip-mdxeditor-scope",
        bordered ? "rounded-md border border-border bg-transparent" : "bg-transparent",
        className,
      )}
      aria-busy="true"
      data-testid="markdown-editor-loading"
    >
      <div className="min-h-10" />
    </div>
  );
}

/** True once the browser has had two frames to paint what is already on screen. */
function usePaintedTwice(): boolean {
  const [painted, setPainted] = useState(false);
  useEffect(() => {
    if (typeof window.requestAnimationFrame !== "function") {
      setPainted(true);
      return;
    }
    let second: number | undefined;
    const first = window.requestAnimationFrame(() => {
      second = window.requestAnimationFrame(() => setPainted(true));
    });
    return () => {
      window.cancelAnimationFrame(first);
      if (second !== undefined) window.cancelAnimationFrame(second);
    };
  }, []);
  return painted;
}

/**
 * First editor of the session: the page around it paints first, then the
 * editor's code is fetched and run. Evaluating a module that size before the
 * first frame held the whole page back by the same amount.
 */
function FirstMarkdownEditor(props: MarkdownEditorProps & { ref: React.Ref<MarkdownEditorRef> }) {
  const { ref, ...editorProps } = props;
  const placeholder = <MarkdownEditorPlaceholder bordered={editorProps.bordered} className={editorProps.className} />;
  if (!usePaintedTwice()) return placeholder;
  return (
    <Suspense fallback={placeholder}>
      <LazyMarkdownEditor {...editorProps} ref={ref} />
    </Suspense>
  );
}

export const MarkdownEditor = forwardRef<MarkdownEditorRef, MarkdownEditorProps>(function MarkdownEditor(props, ref) {
  // Decided once per instance: an editor that started lazily stays on that
  // path, so the loaded module arriving mid-life never remounts it (and drops
  // the caret). Editors mounted after the first load render straight away.
  const [Loaded] = useState(() => loadedModule?.MarkdownEditor);
  if (Loaded) return <Loaded {...props} ref={ref} />;
  return <FirstMarkdownEditor {...props} ref={ref} />;
});
