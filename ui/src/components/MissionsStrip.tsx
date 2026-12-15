import { useQuery } from "@tanstack/react-query";
import { Repeat, Target } from "lucide-react";
import type { MissionSummary, StandingOrderSummary } from "@greatstone/shared";
import { missionsApi } from "@/api/missions";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverDescription, PopoverHeader, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { useCompany } from "@/context/CompanyContext";
import { queryKeys } from "@/lib/queryKeys";
import { Link } from "@/lib/router";
import { formatShortDate, issueUrl } from "@/lib/utils";

function day(iso: string | null | undefined) {
  return iso ? formatShortDate(`${iso}T12:00:00Z`) : null;
}

/** One line under the title: what happens next, and who it waits on. */
export function missionNextLine(mission: MissionSummary): string {
  if (mission.status === "proposed") return "Waiting for your yes in chat";
  if (mission.status === "done") return mission.doneAt ? `Done on ${day(mission.doneAt.slice(0, 10))}` : "Done";
  if (mission.status === "paused") return mission.pausedUntil ? `Paused until ${day(mission.pausedUntil)}` : "Paused until you say";
  const next = mission.nextStep;
  if (!next) return mission.stepsTotal ? "Wrapping up" : "Starting";
  const due = day(next.dueDate);
  const who = next.owner === "person" ? "You" : "Agent";
  return `Next: ${next.title} (${[who, due ? `by ${due}` : null].filter(Boolean).join(", ")})`;
}

/**
 * "On repeat" (John, 15 Dec 2026, GRE-296): the standing orders used to sit as
 * a wrap of pills above the chats and looked messy on a phone. They now live
 * behind one small button that opens a list: title on one line, schedule under it.
 */
function OnRepeatButton({ orders }: { orders: StandingOrderSummary[] }) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="xs" className="rounded-full text-muted-foreground" data-testid="on-repeat-button">
          <Repeat aria-hidden="true" />
          On repeat
          <span className="tabular-nums text-foreground">{orders.length}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-72 p-3" data-testid="standing-orders">
        <PopoverHeader className="px-1 pb-2">
          <PopoverTitle>On repeat</PopoverTitle>
          <PopoverDescription className="text-xs">Routines an agent runs for you without being asked.</PopoverDescription>
        </PopoverHeader>
        <ul aria-label="On repeat" className="flex flex-col">
          {orders.map((order) => (
            <li
              key={order.routineId}
              className="flex items-start gap-2 rounded-md px-1 py-1.5 text-sm"
              title={order.kind === "watch" ? "Tells you only when it matters" : "Sends you a result each time"}
            >
              <Repeat aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-foreground">{order.title}</span>
                {order.scheduleLabel ? <span className="block truncate text-xs text-muted-foreground">{order.scheduleLabel}</span> : null}
              </span>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

/**
 * Missions (John, 11 Dec 2026): the goals an agent is running for you, at the
 * top of Messages. Each card shows progress and the next step; tapping opens
 * the mission (or the plan, while it waits for a yes). Hidden when there are none.
 */
export function MissionsStrip() {
  const { selectedCompanyId } = useCompany();
  const { data } = useQuery({
    queryKey: queryKeys.missions.list(selectedCompanyId ?? ""),
    queryFn: () => missionsApi.list(selectedCompanyId!),
    enabled: !!selectedCompanyId,
    refetchInterval: 60_000,
  });
  const orders = useQuery({
    queryKey: queryKeys.missions.standingOrders(selectedCompanyId ?? ""),
    queryFn: () => missionsApi.standingOrders(selectedCompanyId!),
    enabled: !!selectedCompanyId,
    refetchInterval: 5 * 60_000,
  });
  const missions = (data ?? []).filter((mission) => mission.status === "active" || mission.status === "paused" || mission.status === "proposed" || mission.status === "done");
  const repeats = (orders.data ?? []).filter((order) => order.status === "active");
  if (!missions.length && !repeats.length) return null;
  return (
    <section aria-label="Missions" className="px-3 pb-2" data-testid="missions-strip">
      <div className="flex items-center justify-between gap-2 px-1 pb-1.5">
        {missions.length ? (
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Missions
          </h3>
        ) : null}
        {repeats.length ? <span className="ml-auto"><OnRepeatButton orders={repeats} /></span> : null}
      </div>
      {missions.length ? (
        <ul className="flex snap-x gap-2 overflow-x-auto pb-1">
          {missions.map((mission) => {
            const percent = mission.stepsTotal ? Math.round((mission.stepsDone / mission.stepsTotal) * 100) : 0;
            const href = mission.missionIssueId
              ? issueUrl({ id: mission.missionIssueId, identifier: mission.missionIdentifier })
              : `/approvals/${mission.approvalId}`;
            const doneBy = day(mission.targetDate);
            return (
              <li key={mission.approvalId} className="w-64 shrink-0 snap-start">
                <Link
                  to={href}
                  className="flex h-full flex-col gap-1.5 rounded-xl border border-border bg-card p-3 text-sm shadow-sm transition-colors hover:bg-accent"
                  data-testid="mission-card"
                >
                  <span className="flex items-center gap-1.5 font-semibold text-foreground">
                    <Target aria-hidden="true" className="size-4 shrink-0 text-primary" />
                    <span className="truncate">{mission.title}</span>
                  </span>
                  <span className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span
                      className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-track"
                      role="progressbar"
                      aria-label={`${mission.stepsDone} of ${mission.stepsTotal} steps done`}
                      aria-valuemin={0}
                      aria-valuemax={mission.stepsTotal}
                      aria-valuenow={mission.stepsDone}
                    >
                      <span className="absolute inset-y-0 left-0 rounded-full bg-primary" style={{ width: `${percent}%` }} />
                    </span>
                    <span className="tabular-nums">{mission.stepsDone}/{mission.stepsTotal}</span>
                    {doneBy ? <span>by {doneBy}</span> : null}
                  </span>
                  <span className="line-clamp-2 text-xs text-muted-foreground">{missionNextLine(mission)}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
