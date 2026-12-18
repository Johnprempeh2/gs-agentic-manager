import { Suspense } from "react";
import { Navigate, Outlet, useLocation } from "@/lib/router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { accessApi } from "@/api/access";
import { ApiError } from "@/api/client";
import { authApi } from "@/api/auth";
import { healthApi } from "@/api/health";
import { queryKeys } from "@/lib/queryKeys";
import { BootstrapPendingPage } from "@/components/BootstrapPendingPage";
import { AppShellSkeleton } from "@/components/AppShellSkeleton";
import { lazyPage } from "@/lib/lazy-page";

// Shown only to a person who still has to turn on two-step sign-in; it brings
// the QR code library, which the boot bundle need not (GRE-8208).
const TwoStepSignInSection = lazyPage(() => import("@/components/TwoStepSignInSection"), "TwoStepSignInSection");
import { useSignOut } from "@/hooks/useSignOut";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ServiceHoldBanner, ServiceHoldPage, isServiceStopped } from "@/components/ServiceHoldPage";

function NoBoardAccessPage() {
  return (
    <div className="mx-auto max-w-xl py-10">
      <Card className="block p-6">
        <h1 className="text-xl font-semibold">You are not part of an organisation yet</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          This account is signed in, but it does not have an active organisation membership or instance-admin access on
          this GS Agentic Manager instance.
        </p>
        <p className="mt-2 text-sm text-muted-foreground">
          Ask someone in your organisation to invite you, or sign in with the account you were invited on.
        </p>
      </Card>
    </div>
  );
}

/**
 * A refetch that could not reach the server keeps what was already loaded on
 * screen (the connection notice says so) instead of replacing the app with an
 * error. Any other failure, or one before anything loaded, still stops here.
 */
function blockingError(query: { error: unknown; data: unknown }): Error | null {
  if (!query.error) return null;
  if (query.data !== undefined && query.error instanceof TypeError) return null;
  return query.error instanceof Error ? query.error : new Error("Failed to load app state");
}

/** An admin requires two-step sign-in and this person has not turned it on yet. */
function TwoStepRequiredPage() {
  const signOut = useSignOut();
  return (
    <div className="mx-auto max-w-2xl py-10">
      <Card className="block space-y-6 p-6">
        <div className="space-y-2">
          <h1 className="text-xl font-semibold">Turn on two-step sign-in to continue</h1>
          <p className="text-sm text-muted-foreground">
            An admin of this GS Agentic Manager instance requires two-step sign-in for everyone. It takes about a
            minute with an authenticator app on your phone.
          </p>
        </div>
        <Suspense fallback={null}>
          <TwoStepSignInSection />
        </Suspense>
        <Button type="button" variant="outline" onClick={() => signOut.mutate()} disabled={signOut.isPending}>
          Sign out
        </Button>
      </Card>
    </div>
  );
}

function LocalOperatorSignIn() {
  return (
    <div className="mx-auto max-w-xl py-10">
      <Card className="flex flex-col gap-3 p-6">
        <h1 className="text-xl font-semibold">Open GSAM from your terminal</h1>
        <p className="text-sm text-muted-foreground">
          This board only opens in a browser you signed in from this computer. Run this command in a terminal:
        </p>
        <pre className="rounded-md bg-muted px-3 py-2 text-sm"><code>gsam open</code></pre>
        <p className="text-sm text-muted-foreground">
          It opens the board here and keeps this browser signed in.
        </p>
      </Card>
    </div>
  );
}

function NotAnsweringPage({ onRetry }: { onRetry: () => void }) {
  return (
    <div className="mx-auto max-w-xl py-10">
      <Card className="block p-6">
        <h1 className="text-xl font-semibold">GSAM is not answering</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          This device may be offline, or the computer that runs GSAM may be asleep or restarting.
        </p>
        <Button type="button" className="mt-4" onClick={onRetry}>
          Try again
        </Button>
      </Card>
    </div>
  );
}

export function CloudAccessGate({ allowMembershipRequest = false }: { allowMembershipRequest?: boolean } = {}) {
  const location = useLocation();
  const queryClient = useQueryClient();
  const healthQuery = useQuery({
    queryKey: queryKeys.health,
    queryFn: () => healthApi.get(),
    retry: false,
    refetchInterval: (query) => {
      const data = query.state.data as
        | { deploymentMode?: "local_trusted" | "authenticated"; bootstrapStatus?: "ready" | "bootstrap_pending"; service?: unknown }
        | undefined;
      if (data?.deploymentMode === "authenticated" && data.bootstrapStatus === "bootstrap_pending") return 2000;
      // A GSAM for Mac install: a pause, stop, resume or renewal shows within a minute.
      return data?.service ? 60_000 : false;
    },
    refetchIntervalInBackground: true,
  });

  const isAuthenticatedMode = healthQuery.data?.deploymentMode === "authenticated";
  const isBootstrapPending = isAuthenticatedMode && healthQuery.data?.bootstrapStatus === "bootstrap_pending";
  const sessionQuery = useQuery({
    queryKey: queryKeys.auth.session,
    queryFn: () => authApi.getSession(),
    enabled: isAuthenticatedMode,
    retry: false,
  });

  const twoStepQuery = useQuery({
    queryKey: queryKeys.auth.twoStep,
    queryFn: () => authApi.getTwoStepStatus(),
    enabled: isAuthenticatedMode && !isBootstrapPending && !!sessionQuery.data,
    retry: false,
  });
  // Until two-step sign-in is on, the server answers only sign-in and setup.
  const twoStepSetupRequired = Boolean(
    twoStepQuery.data?.required && twoStepQuery.data.available && !twoStepQuery.data.enabled,
  );

  const boardAccessQuery = useQuery({
    queryKey: queryKeys.access.currentBoardAccess,
    queryFn: () => accessApi.getCurrentBoardAccess(),
    enabled:
      isAuthenticatedMode && !isBootstrapPending && !!sessionQuery.data && twoStepQuery.isFetched && !twoStepSetupRequired,
    retry: false,
  });
  const claimMutation = useMutation({
    mutationFn: () => accessApi.claimBootstrapAdmin(),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.auth.session });
      await queryClient.invalidateQueries({ queryKey: queryKeys.health });
      await queryClient.invalidateQueries({ queryKey: queryKeys.companies.all });
      await queryClient.invalidateQueries({ queryKey: queryKeys.companies.stats });
      await queryClient.invalidateQueries({ queryKey: queryKeys.access.currentBoardAccess });
    },
  });

  if (
    healthQuery.isLoading ||
    (isAuthenticatedMode && sessionQuery.isLoading) ||
    (isAuthenticatedMode && !isBootstrapPending && !!sessionQuery.data && twoStepQuery.isLoading) ||
    (isAuthenticatedMode && !isBootstrapPending && !!sessionQuery.data && boardAccessQuery.isLoading)
  ) {
    return <AppShellSkeleton />;
  }

  // GSAM for Mac: a stopped service or an ended subscription replaces the app,
  // signed in or not. The export page stays open so the customer keeps their data.
  const service = healthQuery.data?.service;
  const onExportPage = /\/company\/export(\/|$)/.test(location.pathname);
  if (service && isServiceStopped(service) && !onExportPage) {
    return <ServiceHoldPage service={service} signedIn={Boolean(sessionQuery.data)} />;
  }

  if (healthQuery.data?.localOperatorSignInRequired) {
    return <LocalOperatorSignIn />;
  }

  if (twoStepSetupRequired) {
    return <TwoStepRequiredPage />;
  }

  const gateError = blockingError(healthQuery) ?? blockingError(boardAccessQuery);
  if (gateError) {
    if (gateError instanceof TypeError) {
      return (
        <NotAnsweringPage
          onRetry={() => {
            void healthQuery.refetch();
            if (boardAccessQuery.error) void boardAccessQuery.refetch();
          }}
        />
      );
    }
    return (
      <div className="mx-auto max-w-xl py-10 text-sm text-destructive">{gateError.message}</div>
    );
  }

  if (isBootstrapPending) {
    const health = healthQuery.data;
    if (!health) {
      return <AppShellSkeleton />;
    }
    const claimError = claimMutation.error instanceof ApiError
      ? { status: claimMutation.error.status, message: claimMutation.error.message }
      : claimMutation.error instanceof Error
        ? { message: claimMutation.error.message }
        : null;
    return (
      <BootstrapPendingPage
        claimAvailable={health.deploymentExposure === "private"}
        hasActiveInvite={health.bootstrapInviteActive}
        session={sessionQuery.data}
        claimState={claimMutation.isSuccess ? "success" : claimMutation.isPending ? "claiming" : "idle"}
        claimError={claimError}
        onClaim={() => claimMutation.mutate()}
      />
    );
  }

  if (isAuthenticatedMode && !sessionQuery.data) {
    const next = encodeURIComponent(`${location.pathname}${location.search}`);
    return <Navigate to={`/auth?next=${next}`} replace />;
  }

  // Private invitation pages may let signed-in nonmembers request access.
  // Their token APIs still enforce membership before granting any authority.
  if (
    !allowMembershipRequest &&
    isAuthenticatedMode &&
    sessionQuery.data &&
    !boardAccessQuery.data?.isInstanceAdmin &&
    (boardAccessQuery.data?.companyIds.length ?? 0) === 0
  ) {
    return <NoBoardAccessPage />;
  }

  return (
    <>
      {service ? <ServiceHoldBanner service={service} /> : null}
      <Outlet />
    </>
  );
}
