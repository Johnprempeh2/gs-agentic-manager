// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PersonCalendar } from "@greatstone/shared";
import { describe, expect, it } from "vitest";
import { MeetingBriefsCard } from "./MeetingBriefsCard";
import { queryKeys } from "../lib/queryKeys";

function render(calendar: PersonCalendar | null) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(queryKeys.myCalendar("c1"), { calendar });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <MeetingBriefsCard companyId="c1" />
    </QueryClientProvider>,
  );
}

const linked: PersonCalendar = {
  id: "k1", userId: "u", agentId: "a", label: "My calendar", source: "calendar.google.com", leadMinutes: 15, followUps: true,
  status: "active", lastFetchedAt: null, lastError: null, upcoming: 3, createdAt: new Date().toISOString(),
};

describe("MeetingBriefsCard", () => {
  it("asks for the private iCal link with where to find it", () => {
    const html = render(null);
    expect(html).toContain("Meeting briefs");
    expect(html).toContain("Secret address in iCal format");
    expect(html).toContain("Link");
  });

  it("shows the linked calendar by host only, with an unlink button", () => {
    const html = render(linked);
    expect(html).toContain("Linked to calendar.google.com");
    expect(html).toContain("3 meetings coming up");
    expect(html).toContain("Unlink");
  });

  it("says when the link stopped working", () => {
    expect(render({ ...linked, status: "failing", lastError: "The calendar link answered 404" })).toContain("Can&#x27;t read it: The calendar link answered 404");
  });
});
