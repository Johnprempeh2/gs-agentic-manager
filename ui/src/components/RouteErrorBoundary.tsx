import { Component, type ErrorInfo, type ReactNode } from "react";
import { useLocation, useNavigate } from "@/lib/router";
import { Button } from "@/components/ui/button";
import { captureBrowserException } from "@/lib/sentry";

type RouteErrorBoundaryInnerProps = {
  resetKey: string;
  onReset: () => void;
  children: ReactNode;
};

type RouteErrorBoundaryState = {
  error: Error | null;
};

class RouteErrorBoundaryInner extends Component<RouteErrorBoundaryInnerProps, RouteErrorBoundaryState> {
  override state: RouteErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): RouteErrorBoundaryState {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error("Page render failed", { error, componentStack: info.componentStack });
    captureBrowserException(error, { boundary: "route", componentStack: info.componentStack });
  }

  override componentDidUpdate(prevProps: RouteErrorBoundaryInnerProps): void {
    // A render throw with no boundary unmounts the whole app, so navigating
    // away (back button included) can't recover without a hard refresh. We sit
    // above the routed <Outlet />, so reset whenever the route changes.
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;

    return (
      <div className="max-w-2xl space-y-4 px-4 py-10" data-testid="route-error">
        <div>
          <h1 className="text-lg font-semibold">This page didn't load</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Something broke on our side, not anything you did. Reloading usually fixes it. If it keeps happening, tell your GSAM admin.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" onClick={() => window.location.reload()}>
            Reload page
          </Button>
          <Button variant="outline" size="sm" onClick={this.props.onReset}>
            Go back
          </Button>
        </div>
        <details className="text-sm text-muted-foreground">
          <summary className="cursor-pointer select-none">Show details</summary>
          <pre className="mt-2 overflow-auto rounded-md border border-border bg-muted px-3 py-2 text-xs whitespace-pre-wrap">
            {error.message}
          </pre>
        </details>
      </div>
    );
  }
}

export function RouteErrorBoundary({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const resetKey = `${location.pathname}${location.search}`;

  return (
    <RouteErrorBoundaryInner resetKey={resetKey} onReset={() => navigate(-1)}>
      {children}
    </RouteErrorBoundaryInner>
  );
}
