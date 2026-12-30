import { Suspense, useEffect } from "react";
import { useLocation } from "@/lib/router";
import { useDialog } from "../context/DialogContext";
import { useOpenedOnce } from "../hooks/useOpenedOnce";
import { lazyPage } from "../lib/lazy-page";
import { isOnboardingPath } from "../lib/onboarding-route";

const loadNewIssueDialog = () => import("./NewIssueDialog");
/** Quiet time after mount before the New task dialog's code is fetched ahead of a click. */
export const NEW_ISSUE_DIALOG_PREFETCH_DELAY_MS = 3000;
let newIssueDialogPrefetched = false;
const NewIssueDialog = lazyPage(loadNewIssueDialog, "NewIssueDialog");
const NewProjectDialog = lazyPage(() => import("./NewProjectDialog"), "NewProjectDialog");
const NewGoalDialog = lazyPage(() => import("./NewGoalDialog"), "NewGoalDialog");
const NewAgentDialog = lazyPage(() => import("./NewAgentDialog"), "NewAgentDialog");
const OnboardingWizardVariant = lazyPage(
  () => import("./OnboardingWizardVariant"),
  "OnboardingWizardVariant",
);

/** The new task, project, goal and agent dialogs, loaded when first opened. */
export function OnDemandCreateDialogs() {
  const { newIssueOpen, newProjectOpen, newGoalOpen, newAgentOpen } = useDialog();
  const issue = useOpenedOnce(newIssueOpen);
  const project = useOpenedOnce(newProjectOpen);
  const goal = useOpenedOnce(newGoalOpen);
  const agent = useOpenedOnce(newAgentOpen);

  // New task is the one people reach for most; fetch it ahead of the first tap,
  // but only after a quiet moment. The browser reports idle while a cold page
  // still waits on its own requests, and the dialog brings the Markdown editor
  // (about 20 files, 1 MB) that then queued ahead of the board's columns (GRE-8192).
  // A navigation is not a quiet moment either: the wait restarts on each one, so
  // on a slow machine the dialog's files do not land inside a task open (GRE-10170).
  const { pathname } = useLocation();
  useEffect(() => {
    if (newIssueDialogPrefetched) return;
    const prefetch = () => {
      newIssueDialogPrefetched = true;
      void loadNewIssueDialog().catch(() => {
        newIssueDialogPrefetched = false;
      });
    };
    let idleId: number | undefined;
    const timer = window.setTimeout(() => {
      if (typeof window.requestIdleCallback === "function") {
        idleId = window.requestIdleCallback(prefetch, { timeout: 5000 });
      } else {
        prefetch();
      }
    }, NEW_ISSUE_DIALOG_PREFETCH_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      if (idleId !== undefined) window.cancelIdleCallback(idleId);
    };
  }, [pathname]);

  return (
    <Suspense fallback={null}>
      {issue ? <NewIssueDialog /> : null}
      {project ? <NewProjectDialog /> : null}
      {goal ? <NewGoalDialog /> : null}
      {agent ? <NewAgentDialog /> : null}
    </Suspense>
  );
}

/** The onboarding wizard, loaded when opened from a button or an onboarding link. */
export function OnDemandOnboarding() {
  const { onboardingOpen } = useDialog();
  const { pathname } = useLocation();
  const show = useOpenedOnce(onboardingOpen || isOnboardingPath(pathname));
  return <Suspense fallback={null}>{show ? <OnboardingWizardVariant /> : null}</Suspense>;
}
