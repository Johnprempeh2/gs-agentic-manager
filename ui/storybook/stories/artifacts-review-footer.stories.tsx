import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { IssueWorkProduct } from "@greatstone/shared";
import { queryKeys } from "@/lib/queryKeys";
import { ArtifactsPanel } from "@/components/ArtifactsPanel";

// The artifact document viewer with its sticky review footer (GRE-7520): the
// Approve / Reject pair follows the design guide's "Decision buttons" pattern.

const TASK_ID = "issue-hire-proposal";
const DOC_TITLE = "Hire proposal: two engineers for the client portal";

const proposal = {
  id: "wp-hire-1",
  issueId: TASK_ID,
  title: DOC_TITLE,
  type: "document",
  status: "ready_for_review",
  reviewState: "needs_board_review",
  url: null,
  summary: "Two senior engineers for twelve weeks, starting in January.",
  createdAt: new Date("2026-12-01T09:00:00Z"),
  updatedAt: new Date("2026-12-05T16:30:00Z"),
} as unknown as IssueWorkProduct;

const DOC_BODY = `# Hire proposal

The client portal needs two more engineers to hold the January date.

## Who

- One senior full-stack engineer (React, Node) for the portal itself.
- One platform engineer for the data pipeline and deployment.

## Cost

Twelve weeks each at the agreed day rate. The budget line is in the project plan.

## Risks

Starting later than the second week of January pushes the first client review by a month.
`;

function ReviewFooterStory({ status, reviewState }: { status: string; reviewState: string | null }) {
  const [client] = useState(() => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { staleTime: Infinity, retry: false, refetchInterval: false } },
    });
    queryClient.setQueryData(queryKeys.issues.workProducts(TASK_ID), [{ ...proposal, status, reviewState }]);
    queryClient.setQueryData(queryKeys.issues.documents(TASK_ID), { key: "plan", body: DOC_BODY });
    return queryClient;
  });

  return (
    <QueryClientProvider client={client}>
      <div className="mx-auto flex h-dvh w-full max-w-md flex-col border-x border-border bg-background">
        <ArtifactsPanel
          taskId={TASK_ID}
          openDocKey="plan"
          openDocTitle={DOC_TITLE}
          onClearOpenDoc={() => {}}
          onApprove={() => {}}
          onReject={() => {}}
        />
      </div>
    </QueryClientProvider>
  );
}

const meta: Meta<typeof ReviewFooterStory> = {
  title: "Issue/Artifacts review footer",
  component: ReviewFooterStory,
  parameters: { layout: "fullscreen" },
};

export default meta;

type Story = StoryObj<typeof ReviewFooterStory>;

export const NeedsReview: Story = {
  args: { status: "ready_for_review", reviewState: "needs_board_review" },
};

export const Approved: Story = {
  args: { status: "approved", reviewState: "approved" },
};
