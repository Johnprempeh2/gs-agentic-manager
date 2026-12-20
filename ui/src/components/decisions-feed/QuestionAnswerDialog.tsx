import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Loader2 } from "lucide-react";
import type { Agent, AskUserQuestionsAnswer, AskUserQuestionsQuestion, IssueThreadInteraction } from "@greatstone/shared";
import { issuesApi } from "../../api/issues";
import { queryKeys } from "../../lib/queryKeys";
import { isIssueThreadInteraction } from "../../lib/issue-thread-interactions";
import { cn } from "../../lib/utils";
import { AttentionInteractionResolver, useInteractionResolutionMutations } from "../AttentionInteractionResolver";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "../ui/dialog";
import { Textarea } from "../ui/textarea";

/** One question's draft: the picked options and the typed note. */
export interface QuestionDraft {
  optionIds: string[];
  note: string;
}

/** The note is sent when the question takes free text, or its free-text option is picked. */
export function questionTakesNote(question: AskUserQuestionsQuestion, draft: QuestionDraft | undefined): boolean {
  if (question.allowOther !== false) return true;
  return question.options.some((option) => option.freeText && (draft?.optionIds ?? []).includes(option.id));
}

export function questionAnswered(question: AskUserQuestionsQuestion, draft: QuestionDraft | undefined): boolean {
  if (!draft) return false;
  if (draft.optionIds.length > 0) return true;
  return questionTakesNote(question, draft) && draft.note.trim().length > 0;
}

/** The answers to send: one per answered question, in question order. */
export function draftAnswers(
  questions: AskUserQuestionsQuestion[],
  drafts: Record<string, QuestionDraft>,
): AskUserQuestionsAnswer[] {
  return questions.flatMap((question) => {
    const draft = drafts[question.id];
    if (!questionAnswered(question, draft)) return [];
    const note = draft!.note.trim();
    return [{
      questionId: question.id,
      optionIds: draft!.optionIds,
      ...(note && questionTakesNote(question, draft) ? { otherText: note } : {}),
    }];
  });
}

export interface QuestionAnswerDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  companyId: string;
  issueId: string;
  interactionId: string;
  /** The card title, so John knows which task asks. */
  title: string;
  agentMap?: Map<string, Agent>;
  currentUserId?: string | null;
  /** Called once the answers are saved and the agent is woken. */
  onAnswered: () => void;
}

/**
 * The answer pop-up of a question card (GRE-8805). Tapping a question card
 * opens it: it walks through the agent's questions one at a time, then sends
 * every answer at once, which wakes the agent. It never cancels or tables the
 * task; closing it leaves the question open.
 */
export function QuestionAnswerDialog({
  open,
  onOpenChange,
  companyId,
  issueId,
  interactionId,
  title,
  agentMap,
  currentUserId,
  onAnswered,
}: QuestionAnswerDialogProps) {
  const { data: interactions, isLoading, error } = useQuery({
    queryKey: queryKeys.issues.interactions(issueId),
    queryFn: () => issuesApi.listInteractions(issueId),
    enabled: open && !!issueId,
  });
  const interaction = useMemo<IssueThreadInteraction | null>(() => {
    const match = (interactions ?? []).find((entry) => entry.id === interactionId);
    return match && isIssueThreadInteraction(match) ? match : null;
  }, [interactions, interactionId]);

  const answered = () => {
    onOpenChange(false);
    onAnswered();
  };

  const questions = interaction?.kind === "ask_user_questions" && interaction.status === "pending"
    ? interaction.payload.questions
    : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent scrollBody className="max-h-(--sz-85vh) sm:max-w-xl" data-question-answer-dialog>
        <DialogHeader>
          <DialogTitle className="pr-6 leading-snug">Answer the questions</DialogTitle>
          <DialogDescription>{title}</DialogDescription>
        </DialogHeader>
        {isLoading ? (
          <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Loading the questions…
          </p>
        ) : error ? (
          <p className="text-sm text-destructive" role="alert">
            Could not load the questions. Close this and try again, or open the task.
          </p>
        ) : questions && questions.length > 0 ? (
          <QuestionStepper
            key={interactionId}
            companyId={companyId}
            issueId={issueId}
            interactionId={interactionId}
            questions={questions}
            onAnswered={answered}
          />
        ) : interaction && interaction.status === "pending" ? (
          // A confirmation or a task list: its own card answers it.
          <AttentionInteractionResolver
            companyId={companyId}
            issueId={issueId}
            interactionId={interactionId}
            agentMap={agentMap}
            currentUserId={currentUserId}
            onResolved={answered}
            embedded
          />
        ) : (
          <p className="text-sm text-muted-foreground">This question is already answered or closed.</p>
        )}
      </DialogContent>
    </Dialog>
  );
}

function QuestionStepper({
  companyId,
  issueId,
  interactionId,
  questions,
  onAnswered,
}: {
  companyId: string;
  issueId: string;
  interactionId: string;
  questions: AskUserQuestionsQuestion[];
  onAnswered: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, QuestionDraft>>({});
  const { respondMutation } = useInteractionResolutionMutations({ companyId, issueId, onResolved: onAnswered });

  const question = questions[index]!;
  const draft = drafts[question.id];
  const isLast = index === questions.length - 1;
  const canMoveOn = !question.required || questionAnswered(question, draft);
  const answers = draftAnswers(questions, drafts);
  const allRequired = questions.every((entry) => !entry.required || questionAnswered(entry, drafts[entry.id]));
  const canSubmit = !respondMutation.isPending && allRequired && answers.length > 0;
  const takesNote = questionTakesNote(question, draft);

  const update = (next: Partial<QuestionDraft>) =>
    setDrafts((current) => ({
      ...current,
      [question.id]: { optionIds: current[question.id]?.optionIds ?? [], note: current[question.id]?.note ?? "", ...next },
    }));

  const pick = (optionId: string) => {
    const picked = draft?.optionIds ?? [];
    if (question.selectionMode !== "multi") return update({ optionIds: [optionId] });
    update({ optionIds: picked.includes(optionId) ? picked.filter((id) => id !== optionId) : [...picked, optionId] });
  };

  return (
    <div className="grid gap-4" data-question-step={index + 1}>
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <span className="shrink-0 font-semibold tabular-nums">
          Question {index + 1} of {questions.length}
        </span>
        <div
          className="h-1.5 flex-1 overflow-hidden rounded-full bg-track"
          role="progressbar"
          aria-label="Questions"
          aria-valuemin={0}
          aria-valuemax={questions.length}
          aria-valuenow={index + 1}
        >
          <div
            className="h-full rounded-full bg-primary transition-[width]"
            style={{ width: `${Math.round(((index + 1) / questions.length) * 100)}%` }}
          />
        </div>
      </div>

      <div className="space-y-1">
        <h3 className="text-base font-semibold leading-snug break-words">{question.prompt}</h3>
        {question.helpText ? <p className="text-sm text-muted-foreground">{question.helpText}</p> : null}
        {!question.required ? <p className="text-xs text-muted-foreground">Optional</p> : null}
      </div>

      {question.options.length > 0 ? (
        <div
          className="space-y-2"
          role={question.selectionMode === "multi" ? "group" : "radiogroup"}
          aria-label="Options"
        >
          {question.options.map((option) => {
            const isPicked = (draft?.optionIds ?? []).includes(option.id);
            return (
              <button
                key={option.id}
                type="button"
                role={question.selectionMode === "multi" ? "checkbox" : "radio"}
                aria-checked={isPicked}
                onClick={() => pick(option.id)}
                className={cn(
                  "flex w-full items-start rounded-lg border px-4 py-3 text-left transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  isPicked ? "border-primary bg-accent ring-1 ring-primary" : "border-border hover:bg-accent/60",
                )}
              >
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">{option.label}</span>
                  {option.description ? (
                    <span className="block text-sm text-muted-foreground">{option.description}</span>
                  ) : null}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}

      {takesNote ? (
        <Textarea
          value={draft?.note ?? ""}
          onChange={(event) => update({ note: event.target.value })}
          placeholder={question.options.length > 0 ? "Add a note (optional)" : "Type your answer"}
          aria-label={question.options.length > 0 ? "Your note" : "Your answer"}
          className="min-h-16"
        />
      ) : null}

      {respondMutation.error ? (
        <p className="text-sm text-destructive" role="alert">
          {(respondMutation.error as Error).message || "Could not send the answers."} Your answers are kept; try again.
        </p>
      ) : null}

      <div className="flex items-center gap-2">
        {index > 0 ? (
          <Button type="button" variant="ghost" onClick={() => setIndex(index - 1)}>
            <ArrowLeft />
            Back
          </Button>
        ) : null}
        <div className="ml-auto">
          {isLast ? (
            <Button
              type="button"
              disabled={!canSubmit}
              onClick={() => respondMutation.mutate({ interactionId, answers })}
            >
              {respondMutation.isPending ? <Loader2 className="animate-spin" /> : null}
              Send answers
            </Button>
          ) : (
            <Button type="button" disabled={!canMoveOn} onClick={() => setIndex(index + 1)}>
              Next
              <ArrowRight />
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
