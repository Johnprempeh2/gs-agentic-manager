import { Button } from "@/components/ui/button";
import { Link } from "@/lib/router";

/** Opens the Connectors setup for a company-wide AI key, on the API key method. */
export function companyAiKeyHref(provider: "anthropic" | "openai") {
  return `/apps/connect?${new URLSearchParams({ source: provider, method: "ai-api_key" }).toString()}`;
}

/** The two buttons that add a company AI key, shared by Settings pages. */
export function CompanyAiKeyButtons({ size = "sm" }: { size?: "sm" | "default" }) {
  return (
    <div className="flex flex-wrap gap-2">
      <Button asChild size={size}>
        <Link to={companyAiKeyHref("anthropic")}>Add a company Claude key</Link>
      </Button>
      <Button asChild size={size} variant="outline">
        <Link to={companyAiKeyHref("openai")}>Add a company OpenAI key</Link>
      </Button>
    </div>
  );
}

/**
 * Settings > Integrations: where an admin adds the AI key that lets every
 * member prompt agents, so nobody has to be sent a key by hand.
 */
export function CompanyAiKeysPanel() {
  return (
    <section
      className="flex flex-col gap-3 rounded-lg border border-border bg-card p-4"
      aria-label="AI keys for agents"
      data-testid="integrations-ai-keys"
    >
      <div className="space-y-1">
        <h2 className="text-sm font-semibold">AI keys for agents</h2>
        <p className="text-sm text-muted-foreground">
          Add one company Claude or OpenAI key and everyone in the organisation can prompt agents, with no key sent to
          anyone. On the setup screen choose "Any human in the organization" and "All agents". Someone's own key always
          comes first.
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CompanyAiKeyButtons />
        <Link
          to="/company/settings/members?tab=ai-access"
          className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
        >
          See who uses which key
        </Link>
      </div>
    </section>
  );
}
