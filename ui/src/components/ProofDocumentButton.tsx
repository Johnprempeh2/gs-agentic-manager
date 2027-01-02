import { useState } from "react";
import { FileText } from "lucide-react";
import type { RequestConfirmationInteraction } from "@greatstone/shared";
import { IssueDocumentSheet } from "./IssueDocumentSheet";
import { Button } from "./ui/button";

/**
 * Opens the document revision that holds the exact change a card asks about, so
 * the card itself can stay in plain words (GRE-10699).
 */
export function ProofDocumentButton({
  interaction,
}: {
  interaction: Pick<RequestConfirmationInteraction, "issueId" | "payload">;
}) {
  const [open, setOpen] = useState(false);
  const proof = interaction.payload.proofDocument;
  if (!proof) return null;
  const { issueId } = interaction;
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-haspopup="dialog"
        data-testid="proof-document-open"
        onClick={() => setOpen(true)}
      >
        <FileText aria-hidden="true" />
        Open the exact change
      </Button>
      <IssueDocumentSheet
        open={open}
        onOpenChange={setOpen}
        document={{
          issueId,
          key: proof.key,
          revisionId: proof.revisionId,
          exactRevision: true,
          label: "The exact change",
          taskHref: `/issues/${issueId}#document-${encodeURIComponent(proof.key)}`,
        }}
      />
    </>
  );
}
