// GRE-7922: test companies used `${lead}${randomUUID().slice(0, 4)}` as their
// issue prefix. Four hex characters collide often enough across many CI runs to
// fail `companies_issue_prefix_idx` (main went red on MBBEA0). A counter makes
// each prefix unique by construction: every test file starts its own embedded
// database, and this module counts every prefix handed out in that file.
let issuedPrefixes = 0;

export function uniqueIssuePrefix(lead: string): string {
  issuedPrefixes += 1;
  return `${lead}${issuedPrefixes.toString(36).toUpperCase().padStart(4, "0")}`;
}
