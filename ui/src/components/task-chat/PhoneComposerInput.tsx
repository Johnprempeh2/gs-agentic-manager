import { forwardRef, useCallback, useImperativeHandle, useLayoutEffect, useRef } from "react";
import type { MarkdownEditorRef } from "@/components/MarkdownEditor";
import { cn } from "@/lib/utils";

/**
 * The phone composer's text box: a plain, native textarea.
 *
 * On iPhone the rich editor (a contenteditable) could take focus and open the
 * keyboard while the typed words never reached the message, so nothing could
 * be sent. A native textarea is what iOS handles best: typing, autocorrect,
 * dictation and the keyboard's own predictions all work. It keeps the rich
 * editor's handle (focus, insertMarkdown, clear) so the composer is unchanged.
 * Markdown typed here is sent as written, as on desktop.
 */
export const PhoneComposerInput = forwardRef<
  MarkdownEditorRef,
  {
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
    readOnly?: boolean;
    className?: string;
  }
>(function PhoneComposerInput({ value, onChange, placeholder, readOnly = false, className }, forwardedRef) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const autoSize = useCallback(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight}px`;
  }, []);

  useLayoutEffect(autoSize, [autoSize, value]);

  useImperativeHandle(forwardedRef, () => ({
    focus: () => {
      const element = textareaRef.current;
      if (!element) return;
      element.focus();
      const end = element.value.length;
      element.setSelectionRange(end, end);
    },
    insertMarkdown: (markdown: string) => {
      if (readOnly) return;
      const element = textareaRef.current;
      const current = element?.value ?? value;
      const start = element?.selectionStart ?? current.length;
      const end = element?.selectionEnd ?? current.length;
      onChange(`${current.slice(0, start)}${markdown}${current.slice(end)}`);
      requestAnimationFrame(() => {
        if (!element) return;
        element.focus();
        const cursor = start + markdown.length;
        element.setSelectionRange(cursor, cursor);
      });
    },
    clear: () => {
      if (textareaRef.current) textareaRef.current.value = "";
      autoSize();
    },
  }), [autoSize, onChange, readOnly, value]);

  return (
    <textarea
      ref={textareaRef}
      data-testid="phone-composer-input"
      value={value}
      placeholder={placeholder}
      readOnly={readOnly}
      rows={1}
      enterKeyHint="enter"
      autoCapitalize="sentences"
      autoCorrect="on"
      spellCheck
      onChange={(event) => onChange(event.target.value)}
      className={cn(
        "block w-full resize-none bg-transparent text-foreground outline-none placeholder:text-muted-foreground",
        className,
      )}
    />
  );
});
