import type { ToolConnectionCredentialSource } from "@greatstone/shared";
import { Navigate, useLocation } from "@/lib/router";
import { useChatConnectorsEnabled } from "@/hooks/useChatConnectorsEnabled";
import { canEnterAppsConnect } from "./app-connect-policy";
import { AppsConnect } from "./AppsConnect";

/**
 * `/apps/connect`: opens the connect flow when the address names an app it can
 * set up, otherwise back to Apps. Its own page file, because the policy carries
 * the app catalogue (about 100 KB of definitions) that the boot bundle should
 * not (GRE-8208).
 */
export function AppsConnectEntryRoute({
  credentialSource = "paperclip_vault",
}: {
  credentialSource?: ToolConnectionCredentialSource;
} = {}) {
  const location = useLocation();
  const searchParams = new URLSearchParams(location.search);
  const { enabled: chatConnectorsEnabled } = useChatConnectorsEnabled();
  return canEnterAppsConnect(searchParams, { chatConnectorsEnabled })
    ? <AppsConnect credentialSource={credentialSource} />
    : <Navigate to="/apps" replace />;
}
