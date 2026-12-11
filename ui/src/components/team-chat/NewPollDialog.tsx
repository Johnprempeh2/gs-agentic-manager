import { useState } from "react";
import { Plus, X } from "lucide-react";
import type { CreateTeamChatPoll } from "@greatstone/shared";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

const MAX_OPTIONS = 10;

/** Ask the group a question with a few answers to vote on. */
export function NewPollDialog({
  open,
  onOpenChange,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (poll: CreateTeamChatPoll) => Promise<void>;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogTitle>New poll</DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">
          Everyone here can vote. You can also type /poll Question | Option | Option in the message box.
        </DialogDescription>
        {/* The dialog unmounts its content on close, so each opening starts empty. */}
        <NewPollForm onSubmit={onSubmit} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function NewPollForm({ onSubmit, onDone }: { onSubmit: (poll: CreateTeamChatPoll) => Promise<void>; onDone: () => void }) {
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState(["", ""]);
  const [multiple, setMultiple] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const filled = options.map((option) => option.trim()).filter(Boolean);
  const distinct = new Set(filled.map((option) => option.toLowerCase())).size === filled.length;
  const ready = question.trim().length > 0 && filled.length >= 2 && distinct;
  const submit = async () => {
    if (!ready || saving) return;
    setSaving(true);
    setError(null);
    try {
      await onSubmit({ question: question.trim(), options: filled, multiple });
      onDone();
    } catch {
      setError("The poll was not sent. Try again in a moment.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Input aria-label="Question" placeholder="Ask a question" value={question} maxLength={200} onChange={(event) => setQuestion(event.target.value)} autoFocus />
      <ul className="flex flex-col gap-2" aria-label="Options">
        {options.map((option, index) => (
          <li key={index} className="flex items-center gap-2">
            <Input
              aria-label={`Option ${index + 1}`}
              placeholder={`Option ${index + 1}`}
              value={option}
              maxLength={80}
              onChange={(event) => setOptions((current) => current.map((value, i) => (i === index ? event.target.value : value)))}
            />
            {options.length > 2 ? (
              <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0" aria-label={`Remove option ${index + 1}`} onClick={() => setOptions((current) => current.filter((_, i) => i !== index))}>
                <X aria-hidden="true" className="size-4" />
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {options.length < MAX_OPTIONS ? (
        <Button type="button" variant="ghost" size="sm" className="self-start gap-1" onClick={() => setOptions((current) => [...current, ""])}>
          <Plus aria-hidden="true" className="size-4" />
          Add an option
        </Button>
      ) : null}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={multiple} onChange={(event) => setMultiple(event.target.checked)} />
        People can choose more than one
      </label>
      {!distinct ? <p className="text-sm text-destructive">Each option needs to be different.</p> : null}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      <div className="flex justify-end">
        <Button type="submit" disabled={!ready || saving}>Send poll</Button>
      </div>
    </form>
  );
}
