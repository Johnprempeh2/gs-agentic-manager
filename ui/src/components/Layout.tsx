import { useUserPreferences } from "../hooks/useUserPreferences";
import { SetupWizardSidebarOutlet } from "./SetupWizard";
import { ChatSetupSidebarProvider } from "@/context/ChatSetupSidebarContext";
import { Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FocusEvent, type MouseEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { useQuery } from "@tanstack/react-query";
import { Outlet, useLocation, useNavigate, useNavigationType, useParams } from "@/lib/router";
import { Sidebar } from "./Sidebar";
import { CompanySettingsSidebar } from "./CompanySettingsSidebar";
import { CompanySettingsNav } from "./access/CompanySettingsNav";
import { AppsSidebar } from "./AppsSidebar";
import { AppDetailSidebar } from "./AppConnectionSidebar";
import { AgentContextualSidebar } from "./AgentContextualSidebar";
import { RoutineContextualSidebar } from "./RoutineContextualSidebar";
import { SkillsContextualSidebar } from "./SkillsContextualSidebar";
import { BreadcrumbBar } from "./BreadcrumbBar";
import { PropertiesPanel } from "./PropertiesPanel";
import { FocusTitleTip } from "./FocusTitleTip";
import {
  OnDemandAskEverestPanel,
  OnDemandCommandPalette,
  OnDemandKeyboardShortcutsCheatsheet,
} from "./OnDemandShellOverlays";
import { EverestOrb } from "./EverestOrb";
import { OnboardingQuestHost } from "./OnboardingQuestHost";
import { OnDemandCreateDialogs } from "./OnDemandDialogs";
import { OPEN_SHORTCUTS_EVENT } from "../lib/shortcuts-sheet";
import { lazyPage } from "../lib/lazy-page";
import { useShellSettled } from "../lib/shell-boot";
import { hasBlockingShortcutDialog, isKeyboardShortcutTextInputTarget } from "../lib/keyboardShortcuts";
import { ToastViewport } from "./ToastViewport";
import { TeamChatAlerts } from "./team-chat/TeamChatAlerts";
import { BlockedDependentsDialogHost } from "./BlockedDependentsDialog";
import { AnnouncementWell } from "./AnnouncementWell";
import { PluginAppShellOverlays } from "./PluginAppShellOverlays";
import { MobileBottomNav } from "./MobileBottomNav";
import { isSettingsWindowFrame } from "./SettingsWindow";
import { AddToHomeScreen } from "./AddToHomeScreen";
import { DailyBrief } from "./DailyBrief";
import { PageSkeleton } from "./PageSkeleton";
import { ShellBootProbe } from "./ShellBootProbe";
import { PullToRefresh } from "./PullToRefresh";
import { useOptionalBreadcrumbs } from "../context/BreadcrumbContext";
import { goBackOr, mobileBackFallback } from "../lib/mobile-back";
import { startVisualViewportSync } from "../lib/ios-keyboard";
import { WorktreeBanner } from "./WorktreeBanner";
import { DevRestartBanner } from "./DevRestartBanner";
import { AppUpdateNotice } from "./AppUpdateNotice";
import { ConnectionNotice } from "./ConnectionNotice";
import { NeedsYouAlert } from "./NeedsYouAlert";
import { OfflineSnapshotSaver } from "./OfflineSnapshotSaver";
import { StandaloneBrowserControls } from "./StandaloneBrowserControls";
import { RouteErrorBoundary } from "./RouteErrorBoundary";
import { SidebarShell } from "./SidebarShell";
import { SecondarySidebar } from "./SecondarySidebar";
import { ContextualSidebarFrame } from "./ContextualSidebarFrame";
import { SidebarAccountMenu } from "./SidebarAccountMenu";
import { useDialogActions } from "../context/DialogContext";
import { GeneralSettingsProvider } from "../context/GeneralSettingsContext";
import { usePanel } from "../context/PanelContext";
import { useCompany } from "../context/CompanyContext";
import { useSidebar } from "../context/SidebarContext";
import { useKeyboardShortcuts } from "../hooks/useKeyboardShortcuts";
import { useCompanyPageMemory } from "../hooks/useCompanyPageMemory";
import { healthApi, healthPollInterval } from "../api/health";
import { resolveArchivedCompanyBounce, shouldSyncCompanySelectionFromRoute } from "../lib/company-selection";
import { useOptionalToastActions } from "../context/ToastContext";
import {
  applyMainContentScrollTop,
  NavigationScrollMemory,
  resetNavigationScroll,
  shouldResetScrollOnNavigation,
} from "../lib/navigation-scroll";
import { queryKeys } from "../lib/queryKeys";
import { scheduleMainContentFocus } from "../lib/main-content-focus";
import { pinDocumentScrollToZero } from "../lib/pin-document-scroll";
import {
  classifyShellRoute,
  getCompanyPathSegments,
  rememberContextualSidebarOrigin,
  type ContextualSidebarSurface,
} from "../lib/shell-navigation";
import { cn } from "../lib/utils";
import { routeSectionKey, useRouteEnterMotion } from "../hooks/useRouteEnterMotion";
import { NotFoundPage } from "../pages/NotFound";
import { PluginSlotMount, resolveRouteSidebarSlot, usePluginSlots } from "../plugins/slots";
import { getAppDetailConnectionId } from "../lib/app-detail-route";

// The conversation list beside a Messages thread: only that route needs it (GRE-8208).
const MessagesPane = lazyPage(() => import("./MessagesPane"), "MessagesPane");

/** How long the pointer rests on the collapsed rail before it opens. */
const PEEK_INTENT_MS = 180;

/**
 * A rail flyout is portalled outside the sidebar panel, but React still sends
 * its mouse enter and leave through the panel's handlers. Only the panel's own
 * DOM counts as the pointer being over the sidebar.
 */
function fromPanel(event: MouseEvent<HTMLDivElement>): boolean {
  return event.currentTarget.contains(event.target as Node);
}

/** Focus that came from the keyboard (Tab), not from a click on a rail icon. */
function isKeyboardFocus(target: EventTarget | null): boolean {
  try {
    return target instanceof Element && target.matches(":focus-visible");
  } catch {
    return true;
  }
}

function getCompanyRouteSegment(pathname: string, companyPrefix: string | undefined): string | null {
  return getCompanyPathSegments(pathname, companyPrefix)[0]?.toLowerCase() ?? null;
}

export function Layout({ sidebarSections }: { sidebarSections?: ReactNode }) {
  const {
    sidebarOpen,
    setSidebarOpen,
    toggleSidebar,
    toggleCollapsed,
    collapsed,
    peeking,
    setPeeking,
    openFlyout,
    isMobile,
  } = useSidebar();
  const { openNewIssue, openOnboarding } = useDialogActions();
  const { togglePanelVisible, panelVisible, panelContent } = usePanel();
  // Optional: Layout also renders in harnesses without a ToastProvider.
  const pushToast = useOptionalToastActions()?.pushToast ?? null;
  const {
    companies,
    loading: companiesLoading,
    selectedCompany,
    selectedCompanyId,
    selectionSource,
    setSelectedCompanyId,
  } = useCompany();
  const {
    companyPrefix,
    pluginRoutePath: matchedPluginRoutePath,
    agentId,
    routineId,
  } = useParams<{
    companyPrefix: string;
    pluginRoutePath?: string;
    agentId?: string;
    routineId?: string;
  }>();
  const navigate = useNavigate();
  const breadcrumbs = useOptionalBreadcrumbs();
  // Where a left-edge swipe goes back to on an inner page (null on a main tab).
  const mobileBackHref = useRef<string | null>(null);
  mobileBackHref.current = isMobile ? mobileBackFallback(breadcrumbs) : null;
  const location = useLocation();
  const navigationType = useNavigationType();
  const shellRoute = classifyShellRoute(location.pathname, companyPrefix);
  const isCompanySettingsRoute = shellRoute.builtInContextualSurface === "settings";
  const companyPathSegments = shellRoute.companySegments;
  const isTaskDetailRoute = shellRoute.isTaskDetail;
  const isMobileChatRoute = shellRoute.isMobileChat;
  const isMessagesRoute = shellRoute.isMessages;
  const useStreamlinedTaskDetailShell = isTaskDetailRoute;
  const isToolsRoute = companyPathSegments[0]?.toLowerCase() === "tools";
  const isAppsRoute = companyPathSegments[0]?.toLowerCase() === "apps";
  const appDetailConnectionId = getAppDetailConnectionId(companyPathSegments);
  const appDetailApplicationId =
    isAppsRoute && companyPathSegments[1]?.toLowerCase() === "app" && companyPathSegments[2]
      ? companyPathSegments[2]
      : null;
  const onboardingTriggered = useRef(false);
  const lastMainScrollTop = useRef(0);
  const previousPathname = useRef<string | null>(null);
  const mainContentRef = useRef<HTMLElement | null>(null);
  useRouteEnterMotion(
    mainContentRef,
    routeSectionKey(location.pathname),
    isMobile ? { pathname: location.pathname, navigationType } : null,
  );
  const scrollMemory = useRef(new NavigationScrollMemory());
  const activeScrollKey = useRef<string>(location.key);
  const [mobileNavVisible, setMobileNavVisible] = useState(true);
  // Task and chat threads read like Messages on a phone: the back arrow is
  // the way out, so the tab bar steps aside and the composer docks low.
  const showMobileNav = mobileNavVisible && !isMobileChatRoute;
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const matchedCompany = useMemo(() => {
    if (!companyPrefix) return null;
    const requestedPrefix = companyPrefix.toUpperCase();
    return companies.find((company) => company.issuePrefix.toUpperCase() === requestedPrefix) ?? null;
  }, [companies, companyPrefix]);
  const hasUnknownCompanyPrefix =
    Boolean(companyPrefix) && !companiesLoading && companies.length > 0 && !matchedCompany;
  const pluginRoutePath = useMemo(
    () => matchedPluginRoutePath?.toLowerCase() ?? getCompanyRouteSegment(location.pathname, companyPrefix),
    [companyPrefix, location.pathname, matchedPluginRoutePath],
  );
  const routeSidebarCompanyId = matchedCompany?.id ?? null;
  const routeSidebarCompanyPrefix = matchedCompany?.issuePrefix ?? null;
  const { slots: routeSidebarSlots } = usePluginSlots({
    slotTypes: ["page", "routeSidebar"],
    companyId: routeSidebarCompanyId,
    enabled: Boolean(routeSidebarCompanyId && pluginRoutePath),
  });
  const routeSidebarSlot = useMemo(
    () => resolveRouteSidebarSlot(routeSidebarSlots, pluginRoutePath),
    [pluginRoutePath, routeSidebarSlots],
  );
  const sidebarContext = useMemo(
    () => ({
      companyId: routeSidebarCompanyId,
      companyPrefix: routeSidebarCompanyPrefix,
    }),
    [routeSidebarCompanyId, routeSidebarCompanyPrefix],
  );
  // Most contextual routes replace the global navigation inside the same
  // sidebar shell. Skills, Apps, Agent details, and Routine details are the
  // exceptions: their local navigation is a second rail
  // beside the persistent company nav.
  const sharedSecondarySidebar = isCompanySettingsRoute ? (
    <CompanySettingsSidebar />
  ) : appDetailConnectionId ? (
    <AppDetailSidebar kind="connection" connectionId={appDetailConnectionId} />
  ) : appDetailApplicationId ? (
    <AppDetailSidebar kind="application" applicationId={appDetailApplicationId} />
  ) : isAppsRoute || isToolsRoute ? (
    <AppsSidebar />
  ) : routeSidebarSlot ? (
    <ContextualSidebarFrame
      surface={`plugin:${routeSidebarSlot.id}`}
      title={routeSidebarSlot.displayName}
    >
      <PluginSlotMount
        slot={routeSidebarSlot}
        context={sidebarContext}
        className="min-h-0 flex-1"
        missingBehavior="placeholder"
      />
    </ContextualSidebarFrame>
  ) : null;
  const secondarySidebar = shellRoute.builtInContextualSurface === "agent" && agentId ? (
    <AgentContextualSidebar agentRef={agentId} />
  ) : shellRoute.builtInContextualSurface === "routine" && routineId ? (
    <SetupWizardSidebarOutlet><RoutineContextualSidebar routineId={routineId} /></SetupWizardSidebarOutlet>
  ) : shellRoute.builtInContextualSurface === "skills" ? (
    <SkillsContextualSidebar />
  ) : sharedSecondarySidebar;
  const hasSecondarySidebar = secondarySidebar != null;
  const keepsPrimarySidebar = hasSecondarySidebar && (
    shellRoute.builtInContextualSurface === "skills"
    || shellRoute.builtInContextualSurface === "agent"
    || shellRoute.builtInContextualSurface === "routine"
    || isAppsRoute
    || isToolsRoute
  );
  const replacesPrimarySidebar = hasSecondarySidebar && !keepsPrimarySidebar;
  const showsAdjacentSecondarySidebar = keepsPrimarySidebar;
  const contextualSurface: ContextualSidebarSurface | null = !hasSecondarySidebar
    ? null
    : routeSidebarSlot && !shellRoute.builtInContextualSurface
      ? `plugin:${routeSidebarSlot.id}`
      : shellRoute.builtInContextualSurface;
  const previousShellRoute = useRef<{
    pathname: string;
    surface: ContextualSidebarSurface | null;
  } | null>(null);
  const { data: health } = useQuery({
    queryKey: queryKeys.health,
    queryFn: () => healthApi.get(),
    retry: false,
    refetchInterval: (query) => healthPollInterval(query.state.data),
    refetchIntervalInBackground: false,
  });
  const keyboardShortcutsEnabled = useUserPreferences().data?.keyboardShortcuts === true;
  // Extras that fetch on mount (needs-me, the lead agent, the quest, the
  // announcement) wait for the first page to paint, like the badges (GRE-8208).
  const shellSettled = useShellSettled();

  useEffect(() => {
    const previous = previousShellRoute.current;
    if (
      contextualSurface
      && companyPrefix
      && previous
      && previous.surface !== contextualSurface
      && previous.pathname !== location.pathname
    ) {
      rememberContextualSidebarOrigin({
        surface: contextualSurface,
        companyPrefix,
        previousPathname: previous.pathname,
      });
    }
    previousShellRoute.current = { pathname: location.pathname, surface: contextualSurface };
  }, [companyPrefix, contextualSurface, location.pathname]);

  useEffect(() => {
    if (companiesLoading || onboardingTriggered.current) return;
    if (health?.deploymentMode === "authenticated") return;
    // Cloud provisions the single company for a stack, and POST /companies is a
    // 403 floor there — auto-opening the wizard could only dead-end.
    if (health?.cloud) return;
    if (companies.length === 0) {
      onboardingTriggered.current = true;
      openOnboarding();
    }
  }, [companies, companiesLoading, openOnboarding, health?.cloud, health?.deploymentMode]);

  useEffect(() => {
    if (!companyPrefix || companiesLoading || companies.length === 0) return;

    if (!matchedCompany) {
      const fallback = (selectedCompanyId ? companies.find((company) => company.id === selectedCompanyId) : null)
        ?? companies[0]
        ?? null;
      if (fallback && selectedCompanyId !== fallback.id) {
        setSelectedCompanyId(fallback.id, { source: "route_sync" });
      }
      return;
    }

    if (companyPrefix !== matchedCompany.issuePrefix) {
      const suffix = location.pathname.replace(/^\/[^/]+/, "");
      navigate(`/${matchedCompany.issuePrefix}${suffix}${location.search}`, { replace: true });
      return;
    }

    // Stale state (remembered paths, history, bookmarks, restored tabs)
    // deposits users into archived companies long after archiving; a cold
    // arrival bounces to an active company instead of dwelling there.
    // Deliberate visits (the company is already the selection) stay put.
    const bounce = resolveArchivedCompanyBounce({
      matchedCompany,
      selectedCompanyId,
      companies,
    });
    if (bounce) {
      pushToast?.({
        title: `${matchedCompany.name} is archived`,
        body: `Switched to ${bounce.name}.`,
        tone: "info",
        dedupeKey: `archived-company-bounce:${matchedCompany.id}`,
      });
      setSelectedCompanyId(bounce.id, { source: "route_sync" });
      navigate(`/${bounce.issuePrefix}/dashboard`, { replace: true });
      return;
    }

    if (
      shouldSyncCompanySelectionFromRoute({
        selectionSource,
        selectedCompanyId,
        routeCompanyId: matchedCompany.id,
      })
    ) {
      setSelectedCompanyId(matchedCompany.id, { source: "route_sync" });
    }
  }, [
    companyPrefix,
    companies,
    companiesLoading,
    matchedCompany,
    location.pathname,
    location.search,
    navigate,
    pushToast,
    selectionSource,
    selectedCompanyId,
    setSelectedCompanyId,
  ]);

  const togglePanel = togglePanelVisible;
  const toggleCollapse = useCallback(() => {
    if (isMobile) toggleSidebar();
    else toggleCollapsed();
  }, [isMobile, toggleCollapsed, toggleSidebar]);
  const openSearch = useCallback(() => {
    document.dispatchEvent(new KeyboardEvent("keydown", {
      key: "k",
      metaKey: true,
      bubbles: true,
      cancelable: true,
    }));
  }, []);

  // Peek for the collapsed rail. Hovering opens it after a short intent delay
  // (PEEK_INTENT_MS), so a pointer only passing over the rail on its way to the
  // page never flashes it open (John, 14 Nov: hover to open). The peek overlays
  // the page; leaving it closes it at once, so the next click lands on what is
  // under the pointer (the Messages list sits right beside the rail). Keyboard
  // focus opens it immediately so tabbing reaches the full nav with its labels;
  // a focus blur closes it debounced. Context gates the effective `peeking` to
  // desktop + collapsed + hover-capable pointers, so these handlers are inert
  // otherwise.
  const peekTimer = useRef<number | null>(null);
  // Whether the pointer is currently over the peek panel. Used to keep the peek
  // open across focus changes (e.g. navigation steals focus to <main>) as long as
  // the user is still hovering — it should only close when they actually mouse off
  // (PAP-10676).
  const pointerInsidePanel = useRef(false);
  // When the user explicitly collapses while the pointer is still over the panel,
  // suppress re-peeking until the pointer actually leaves — otherwise the lingering
  // hover immediately re-expands the rail and the collapse "doesn't take" until the
  // mouse moves away (PAP-10676). Re-armed on the next genuine pointer-leave.
  const suppressPeekRef = useRef(false);
  const clearPeekTimer = useCallback(() => {
    if (peekTimer.current !== null) {
      window.clearTimeout(peekTimer.current);
      peekTimer.current = null;
    }
  }, []);
  const openPeekImmediate = useCallback(() => {
    clearPeekTimer();
    setPeeking(true);
  }, [clearPeekTimer, setPeeking]);
  const closePeek = useCallback(() => {
    clearPeekTimer();
    peekTimer.current = window.setTimeout(() => setPeeking(false), 120);
  }, [clearPeekTimer, setPeeking]);
  // A nav group's flyout menu is open (Sidebar.tsx). While it is, the peek holds
  // still: it neither opens nor closes under the menu, which would move the
  // group row and drag the menu away from a pointer on its way into it.
  const flyoutOpenRef = useRef(false);
  flyoutOpenRef.current = openFlyout != null;
  // Tracked even while expanded so that, at the moment of collapse, we know
  // whether the pointer is over the panel and should suppress the re-peek.
  const handlePanelPointerEnter = useCallback((event: MouseEvent<HTMLDivElement>) => {
    if (!fromPanel(event)) return;
    pointerInsidePanel.current = true;
    if (!collapsed || suppressPeekRef.current) return;
    clearPeekTimer();
    peekTimer.current = window.setTimeout(() => {
      peekTimer.current = null;
      if (!flyoutOpenRef.current) setPeeking(true);
    }, PEEK_INTENT_MS);
  }, [collapsed, clearPeekTimer, setPeeking]);
  const handlePanelPointerLeave = useCallback((event: MouseEvent<HTMLDivElement>) => {
    if (!fromPanel(event)) return;
    pointerInsidePanel.current = false;
    suppressPeekRef.current = false; // pointer left — re-arm peek for the next hover
    clearPeekTimer();
    // Committed before the next pointer event: a mouse leave is not a discrete
    // event, so React would otherwise let a click that follows within a frame
    // hit the still-open overlay instead of the list beside it.
    if (!flyoutOpenRef.current) flushSync(() => setPeeking(false));
  }, [clearPeekTimer, setPeeking]);
  // When the flyout closes (an item chosen, a click outside, Escape) the peek
  // closes too unless the pointer is back over the sidebar.
  useEffect(() => {
    if (openFlyout == null && !pointerInsidePanel.current) {
      clearPeekTimer();
      setPeeking(false);
    }
  }, [openFlyout, clearPeekTimer, setPeeking]);
  const handlePanelFocus = useCallback((event: FocusEvent<HTMLDivElement>) => {
    // React sends focus inside portals (a rail flyout menu) through here too;
    // only focus that lands in the panel itself opens the peek.
    if (suppressPeekRef.current || !event.currentTarget.contains(event.target as Node) || !isKeyboardFocus(event.target)) return;
    openPeekImmediate();
  }, [openPeekImmediate]);
  // Close on focus leaving the panel only when the pointer isn't hovering it.
  // Clicking a rail/peek nav item moves focus to <main> on navigation; if the
  // mouse is still over the flyout we keep it open until the pointer leaves.
  const handlePanelBlur = useCallback(() => {
    if (pointerInsidePanel.current || flyoutOpenRef.current) return;
    closePeek();
  }, [closePeek]);

  // Tidy up any pending peek timer on unmount.
  useEffect(() => clearPeekTimer, [clearPeekTimer]);

  // An explicit collapse must be atomic: cancel any in-flight/active peek, and if
  // the pointer is still over the panel suppress re-peeking until it leaves, so the
  // rail doesn't immediately re-expand under the lingering hover (PAP-10676).
  const wasCollapsed = useRef(collapsed);
  useEffect(() => {
    if (collapsed !== wasCollapsed.current) {
      if (collapsed) {
        clearPeekTimer();
        setPeeking(false);
        suppressPeekRef.current = pointerInsidePanel.current;
      } else {
        suppressPeekRef.current = false;
      }
      wasCollapsed.current = collapsed;
    }
  }, [collapsed, clearPeekTimer, setPeeking]);

  // Intentionally do NOT close the peek on navigation: clicking a nav item means
  // the pointer is still over the flyout, so it should stay open until the user
  // actually mouses off (handled by onPanelMouseLeave) or blurs out / hits Escape
  // (PAP-10676). Auto-closing here made the sidebar collapse on every page change.

  // Escape closes an open peek without trapping the pointer.
  useEffect(() => {
    if (!peeking) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        clearPeekTimer();
        setPeeking(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [peeking, clearPeekTimer, setPeeking]);

  useCompanyPageMemory();

  useKeyboardShortcuts({
    enabled: keyboardShortcutsEnabled,
    onNewIssue: () => openNewIssue(),
    onSearch: openSearch,
    onToggleSidebar: toggleCollapse,
    onTogglePanel: togglePanel,
    onShowShortcuts: () => setShortcutsOpen(true),
    onGoToInbox: () => navigate("/inbox"),
  });

  // "?" opens the shortcuts sheet even when single-key shortcuts are off,
  // so everyone can find Cmd/Ctrl+K and Cmd/Ctrl+J.
  useEffect(() => {
    function openSheet() {
      setShortcutsOpen(true);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (keyboardShortcutsEnabled) return;
      if (event.key !== "?" || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      if (isKeyboardShortcutTextInputTarget(event.target) || hasBlockingShortcutDialog()) return;
      event.preventDefault();
      openSheet();
    }
    window.addEventListener(OPEN_SHORTCUTS_EVENT, openSheet);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener(OPEN_SHORTCUTS_EVENT, openSheet);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [keyboardShortcutsEnabled]);

  useEffect(() => {
    if (!isMobile) {
      setMobileNavVisible(true);
      return;
    }
    lastMainScrollTop.current = 0;
    setMobileNavVisible(true);
  }, [isMobile]);

  // Swipe gesture to open/close sidebar on mobile
  useEffect(() => {
    if (!isMobile) return;

    const EDGE_ZONE = 30; // px from left edge to start open-swipe
    const MIN_DISTANCE = 50; // minimum horizontal swipe distance
    const MAX_VERTICAL = 75; // max vertical drift before we ignore

    let startX = 0;
    let startY = 0;

    const onTouchStart = (e: TouchEvent) => {
      const t = e.touches[0]!;
      startX = t.clientX;
      startY = t.clientY;
    };

    const onTouchEnd = (e: TouchEvent) => {
      const t = e.changedTouches[0]!;
      const dx = t.clientX - startX;
      const dy = Math.abs(t.clientY - startY);

      if (dy > MAX_VERTICAL) return; // vertical scroll, ignore

      // Swipe right from the left edge: back on an inner page, like a native
      // app; open the menu on a main tab.
      if (!sidebarOpen && startX < EDGE_ZONE && dx > MIN_DISTANCE) {
        if (mobileBackHref.current) goBackOr(navigate, mobileBackHref.current);
        else setSidebarOpen(true);
        return;
      }

      // Swipe left when open → close
      if (sidebarOpen && dx < -MIN_DISTANCE) {
        setSidebarOpen(false);
      }
    };

    document.addEventListener("touchstart", onTouchStart, { passive: true });
    document.addEventListener("touchend", onTouchEnd, { passive: true });

    return () => {
      document.removeEventListener("touchstart", onTouchStart);
      document.removeEventListener("touchend", onTouchEnd);
    };
  }, [isMobile, sidebarOpen, setSidebarOpen, navigate]);

  const updateMobileNavVisibility = useCallback((currentTop: number) => {
    const delta = currentTop - lastMainScrollTop.current;

    if (currentTop <= 24) {
      setMobileNavVisible(true);
    } else if (delta > 8) {
      setMobileNavVisible(false);
    } else if (delta < -8) {
      setMobileNavVisible(true);
    }

    lastMainScrollTop.current = currentTop;
  }, []);

  useEffect(() => {
    if (!isMobile) {
      setMobileNavVisible(true);
      lastMainScrollTop.current = 0;
      return;
    }

    const onScroll = () => {
      updateMobileNavVisibility(window.scrollY || document.documentElement.scrollTop || 0);
    };

    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });

    return () => {
      window.removeEventListener("scroll", onScroll);
    };
  }, [isMobile, updateMobileNavVisibility]);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;

    document.body.style.overflow = isMobile ? "visible" : "clip";

    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [isMobile]);

  // `scrollIntoView` walks every ancestor scroll container. On a long thread
  // the post-submit `scrollIntoView` on the new comment reaches `<html>` and
  // animates `documentElement.scrollTop` via the browser's internal scroll
  // algorithm, which bypasses the CSS `overflow` on the root element and
  // visually shifts the entire shell (sidebar included) off-screen. Pin
  // both roots to scrollTop=0 on every scroll tick.
  useEffect(() => {
    if (isMobile) return;
    return pinDocumentScrollToZero();
  }, [isMobile]);

  // Phone: keep the header on the visible top while the keyboard pans the
  // page, and settle the layout once the keyboard closes (see ios-keyboard).
  useEffect(() => {
    if (!isMobile) return;
    return startVisualViewportSync();
  }, [isMobile]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const mainContent = mainContentRef.current;
    return scheduleMainContentFocus(mainContent);
  }, [location.pathname]);

  // Continuously record the scroll offset of the active history entry so a
  // later back/forward navigation can restore it (see NavigationScrollMemory).
  useEffect(() => {
    const main = mainContentRef.current;
    if (!main) return;
    const recordScroll = () => {
      scrollMemory.current.remember(activeScrollKey.current, main.scrollTop);
    };
    main.addEventListener("scroll", recordScroll, { passive: true });
    return () => main.removeEventListener("scroll", recordScroll);
  }, []);

  useLayoutEffect(() => {
    const main = mainContentRef.current;
    const shouldResetScroll = shouldResetScrollOnNavigation({
      previousPathname: previousPathname.current,
      pathname: location.pathname,
      navigationType,
      state: location.state,
    });

    previousPathname.current = location.pathname;

    const isHistoryPop = navigationType === "POP";
    const restoredScrollTop = isHistoryPop ? scrollMemory.current.recall(location.key) : 0;
    activeScrollKey.current = location.key;

    if (isHistoryPop) {
      applyMainContentScrollTop(main, restoredScrollTop);
      // Cached page content can finish laying out a frame after commit; re-apply
      // once it has so the restored offset isn't clamped to a shorter interim height.
      const raf = requestAnimationFrame(() => applyMainContentScrollTop(main, restoredScrollTop));
      return () => cancelAnimationFrame(raf);
    }

    if (shouldResetScroll) {
      resetNavigationScroll(main);
    }
  }, [location.key, location.pathname, location.state, navigationType]);

  // Inside a task's settings window: just the page, no sidebar, breadcrumbs or app-wide overlays.
  if (isSettingsWindowFrame()) {
    return (
      <ChatSetupSidebarProvider>
      <GeneralSettingsProvider value={{ keyboardShortcutsEnabled }}>
        <AppUpdateNotice />
        <main id="main-content" className="h-dvh overflow-auto bg-background p-4 text-foreground">
          <RouteErrorBoundary>
            <Suspense fallback={<PageSkeleton variant="detail" />}>
              <Outlet />
            </Suspense>
          </RouteErrorBoundary>
        </main>
        <ToastViewport />
      </GeneralSettingsProvider>
      </ChatSetupSidebarProvider>
    );
  }

  return (
    <ChatSetupSidebarProvider>
    <GeneralSettingsProvider value={{ keyboardShortcutsEnabled }}>
      <div
      className={cn(
        // Phone: the sticky header pads the notch itself, so content scrolling
        // under a see-through status bar never shows behind the clock.
        "text-foreground",
        !isMobile && "pt-(--sz-safe-top)",
        // overflow-x-clip on mobile keeps a stray wide descendant from making the
        // whole viewport scroll horizontally. clip (not hidden) leaves overflow-y
        // computed as visible, so native body scroll + the sticky breadcrumb keep
        // working.
        isMobile ? "min-h-dvh overflow-x-clip" : "flex h-dvh flex-col overflow-clip",
        // Print the page, not the app: one flowing column, no fixed viewport.
        "print:block print:h-auto print:min-h-0 print:overflow-visible print:pt-0",
      )}
      >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-top focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:shadow-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        Skip to Main Content
      </a>
      <WorktreeBanner />
      <DevRestartBanner devServer={health?.devServer} />
      <AppUpdateNotice />
      <ConnectionNotice />
      {shellSettled ? <NeedsYouAlert /> : null}
      <OfflineSnapshotSaver />
      <div className={cn("min-h-0 flex-1 print:block print:overflow-visible", isMobile ? "w-full" : "flex overflow-clip")}>
        {isMobile && sidebarOpen && (
          <button
            type="button"
            className="fixed inset-0 z-drawer gs-scrim"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close sidebar"
          />
        )}

        {isMobile ? (
          <div
            className={cn(
              // The same floating glass as desktop, inset clear of the notch and
              // the home indicator (gs-sidebar-drawer). It follows the theme.
              "gs-rail gs-sidebar-drawer fixed inset-y-0 left-0 z-drawer flex flex-col transition-transform duration-100 ease-out print:hidden",
              sidebarOpen ? "translate-x-0" : "-translate-x-full"
            )}
          >
            {/* w-72 on phones: 44px touch controls need the room (GRE phone audit). */}
            <div className="gs-sidebar-glass w-72">
            <div className="flex flex-1 min-h-0 overflow-hidden">
              <div className="w-full min-w-0 overflow-hidden">
                {hasSecondarySidebar ? (
                  <SecondarySidebar>{secondarySidebar}</SecondarySidebar>
                ) : (
                  <Sidebar>{sidebarSections}</Sidebar>
                )}
              </div>
            </div>
            <SidebarAccountMenu
              deploymentMode={health?.deploymentMode}
              forceExpanded={replacesPrimarySidebar}
            />
            </div>
          </div>
        ) : (
          <SidebarShell
            className="gs-rail print:hidden"
            open={sidebarOpen}
            collapsed={replacesPrimarySidebar ? false : collapsed}
            peeking={replacesPrimarySidebar ? false : peeking}
            resizable
            onPanelMouseEnter={replacesPrimarySidebar ? undefined : handlePanelPointerEnter}
            onPanelMouseLeave={replacesPrimarySidebar ? undefined : handlePanelPointerLeave}
            onPanelFocusCapture={!replacesPrimarySidebar && collapsed ? handlePanelFocus : undefined}
            onPanelBlurCapture={!replacesPrimarySidebar && collapsed ? handlePanelBlur : undefined}
          >
            <div className="flex flex-1 min-h-0">
              {replacesPrimarySidebar ? (
                <SecondarySidebar>{secondarySidebar}</SecondarySidebar>
              ) : (
                <Sidebar>{sidebarSections}</Sidebar>
              )}
            </div>
            <SidebarAccountMenu
              deploymentMode={health?.deploymentMode}
              forceExpanded={replacesPrimarySidebar}
            />
          </SidebarShell>
        )}

        {!isMobile && showsAdjacentSecondarySidebar && !keepsPrimarySidebar ? (
          <SecondarySidebar className="w-60 shrink-0">
            {secondarySidebar}
          </SecondarySidebar>
        ) : null}

        {/* The content area beside the sidebar. In Messages it is the hub: the
            conversation list floats beside the open thread, like a messenger,
            and both fill the height (the list and the thread scroll on their
            own). gs-hub is a size container, so the list folds into one pane
            when the area is too narrow for list plus thread (and the artifacts
            pane when it is open): see greatstone-glass.css. */}
        <div
          data-messages-hub={isMessagesRoute ? "" : undefined}
          data-pane-open={isMessagesRoute && panelVisible && panelContent ? "" : undefined}
          className={cn(isMobile ? "contents" : "gs-hub flex h-full min-w-0 flex-1 print:block print:h-auto")}
        >
        {!isMobile && isMessagesRoute ? (
          <div className="gs-hub-list h-full w-80 shrink-0 flex-col py-2 pr-1 print:hidden" data-testid="messages-list-pane">
            <Suspense fallback={null}>
              <MessagesPane className="gs-sidebar-glass" />
            </Suspense>
          </div>
        ) : null}

        <div
          className={cn("flex min-w-0 flex-col print:block print:h-auto", isMobile ? "w-full" : "h-full flex-1")}
        >
          <div
            className={cn(
              "print:hidden",
              !isMobile && useStreamlinedTaskDetailShell && "hidden",
              isMobile && "sticky top-0 z-sticky gs-glass-bar pt-(--sz-safe-top) translate-y-(--vv-offset-top)",
            )}
          >
            {/* The phone app brings its own back arrow and pull-to-refresh, so it
                needs no browser-controls strip. */}
            <BreadcrumbBar />
            {isMobile && isCompanySettingsRoute ? (
              <div className="border-b border-border px-4 pb-3">
                <CompanySettingsNav />
              </div>
            ) : null}
          </div>
          <div className={cn(
            isMobile ? "block" : "flex flex-1 min-h-0 print:block",
            !isMobile && useStreamlinedTaskDetailShell && "streamlined-task-detail-surface",
          )}>
            {!isMobile && keepsPrimarySidebar ? (
              <SecondarySidebar className="w-60 shrink-0 bg-background">
                {secondarySidebar}
              </SecondarySidebar>
            ) : null}
            <div className={cn(!isMobile && useStreamlinedTaskDetailShell ? "flex min-w-0 flex-1 flex-col" : "contents")}>
              {!isMobile && useStreamlinedTaskDetailShell ? (
                <>
                  <StandaloneBrowserControls mobile={false} />
                  <BreadcrumbBar taskDetailLayout />
                </>
              ) : null}
              <main
              id="main-content"
              ref={mainContentRef}
              tabIndex={-1}
              // Publish the pinned-composer bottom offset to descendants
              // (PAP-495): while the auto-hiding mobile nav is on screen, raise
              // it to the nav height so a sticky composer clears the nav; drop
              // it back to the safe-area dock when the nav hides. Desktop leaves
              // the token at its :root default.
              style={
                isMobile
                  ? ({
                      "--tc-composer-bottom": showMobileNav
                        ? "var(--sz-calc-14)"
                        : "var(--tc-composer-hidden-nav-offset)",
                    } as CSSProperties)
                  : undefined
              }
              className={cn(
                "flex-1 p-4 pb-24 outline-none md:p-6 md:pb-24 print:overflow-visible print:p-0",
                // The task thread owns its scrollable top spacing. Leaving the
                // page shell's top padding in place creates a stationary dark
                // strip below the breadcrumb while messages scroll behind it.
                !isMobile && useStreamlinedTaskDetailShell && "pt-0 md:pt-0",
                // Reserve the scrollbar gutter on desktop so pages whose height
                // changes (e.g. switching skill-detail tabs) don't widen/shift
                // when the vertical scrollbar appears or disappears (PAP-10907).
                isMobile
                  ? isMobileChatRoute && !showMobileNav
                    ? "overflow-visible pb-(--tc-composer-hidden-nav-offset)"
                    : "overflow-visible pb-(--mobile-nav-content-inset)"
                  : "overflow-auto [scrollbar-gutter:stable]",
                // Messages: the thread's composer sits on the bottom edge with the
                // page's own padding (it lifts the Everest orb above itself), so
                // the hub keeps no extra orb clearance.
                !isMobile && isMessagesRoute && "pb-4 md:pb-6",
              )}
            >
              {hasUnknownCompanyPrefix ? (
                <NotFoundPage
                  scope="invalid_company_prefix"
                  requestedPrefix={companyPrefix ?? selectedCompany?.issuePrefix}
                />
              ) : (
                <RouteErrorBoundary>
                  {isMobile && !isMobileChatRoute ? <AddToHomeScreen /> : null}
                  {isMobile && !isMobileChatRoute ? <DailyBrief /> : null}
                  {/* Pages load when opened; keep the shell up while one arrives. */}
                  <Suspense fallback={<PageSkeleton variant="detail" />}>
                    <Outlet />
                    {/* Mounts with the page: opens the badge queries once it has settled (GRE-8197). */}
                    <ShellBootProbe />
                  </Suspense>
                </RouteErrorBoundary>
              )}
              </main>
            </div>
            <div className="contents print:hidden">
              <PropertiesPanel taskDetailLayout={!isMobile && useStreamlinedTaskDetailShell} />
            </div>
          </div>
        </div>
        </div>
      </div>
      {isMobile && <MobileBottomNav visible={showMobileNav} />}
      <PullToRefresh enabled={isMobile && !sidebarOpen} />
      <OnDemandCommandPalette />
      <FocusTitleTip />
      <OnDemandAskEverestPanel />
      {shellSettled ? <EverestOrb /> : null}
      {shellSettled ? <OnboardingQuestHost /> : null}
      <OnDemandCreateDialogs />
      <OnDemandKeyboardShortcutsCheatsheet open={shortcutsOpen} onOpenChange={setShortcutsOpen} singleKeysEnabled={keyboardShortcutsEnabled} />
      <ToastViewport />
      <TeamChatAlerts />
      <BlockedDependentsDialogHost />
      {shellSettled ? <AnnouncementWell health={health} /> : null}
      <PluginAppShellOverlays localTrusted={health?.deploymentMode === "local_trusted"} />
      </div>
    </GeneralSettingsProvider>
    </ChatSetupSidebarProvider>
  );
}
