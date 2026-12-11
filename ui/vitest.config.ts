import path from "path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: [
      // In the app, MarkdownEditor is a thin facade that loads the editor on
      // demand (GRE-8192). Tests render the editor itself, synchronously, as
      // they always have; vi.mock("./MarkdownEditor") lands on the same module.
      { find: "@/components/MarkdownEditor", replacement: path.resolve(__dirname, "./src/components/MarkdownEditorImpl") },
      { find: /^(\.{1,2}(?:\/\.\.)*)\/MarkdownEditor$/, replacement: "$1/MarkdownEditorImpl" },
      { find: "@", replacement: path.resolve(__dirname, "./src") },
      { find: "lexical", replacement: path.resolve(__dirname, "./node_modules/lexical/dist/Lexical.mjs") },
    ],
  },
  test: {
    environment: "node",
    css: { include: [/motion-tokens\.css/] },
    setupFiles: ["./vitest.setup.ts"],
  },
});
