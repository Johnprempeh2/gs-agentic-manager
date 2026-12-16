import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, Bot, Sparkles, User, UserPlus, Vote, X } from "lucide-react";
import { TEAM_CHAT_CATCH_UP_MIN_UNREAD, parseTeamChatGuest, parseTeamChatPollCommand, parseTeamChatReply, teamChatReplyBody, teamChatSnippet, teamChatCatchUpMessage, type IssueComment, type TeamChatSummary } from "@greatstone/shared";
import { accessApi } from "@/api/access";
import { agentsApi } from "@/api/agents";
import { authApi } from "@/api/auth";
import { issuesApi } from "@/api/issues";
import { teamChatsApi } from "@/api/teamChats";
import { ConversationAvatar } from "@/components/ConversationList";
import { FeatureTour } from "@/components/FeatureTour";
import { TaskChatCompactInteractionCard } from "@/components/task-chat/TaskChatCompactInteractionCard";
import { ConversationHeaderActions } from "@/components/MessagesPane";
import { NewTeamChatDialog, type NewTeamChatInput } from "@/components/NewTeamChatDialog";
import { desktopAlertsPermission } from "@/components/team-chat/TeamChatAlerts";
import { NewPollDialog } from "@/components/team-chat/NewPollDialog";
import { TeamChatOpenItems } from "@/components/team-chat/TeamChatOpenItems";
import { TeamChatPinned } from "@/components/team-chat/TeamChatPinned";
import { TeamChatPollCard } from "@/components/team-chat/TeamChatPollCard";
import { TeamChatReactions } from "@/components/team-chat/TeamChatReactions";
import { scrollTeamChatToLatest, TeamChatThread } from "@/components/team-chat/TeamChatThread";
import { Button } from "@/components/ui/button";
import { useBreadcrumbs } from "@/context/BreadcrumbContext";
import { useCompany } from "@/context/CompanyContext";
import { useSidebar } from "@/context/SidebarContext";
import { useConfirm } from "@/context/ConfirmContext";
import { useToastActions } from "@/context/ToastContext";
import { ErrorState } from "@/components/ErrorState";
import { usePushNotifications } from "@/hooks/usePushNotifications";
import { useLiveAgents } from "@/hooks/useLiveAgents";
import { useTeamChatEnabled } from "@/hooks/useTeamChatEnabled";
import { buildCompanyUserLabelMap, isAgentTaskTarget } from "@/lib/company-members";
import { chatConversationKey } from "@/lib/conversations";
import { TEAM_CHAT_TOUR } from "@/lib/feature-tours";
import { INSTANCE_SETTINGS_PATH_PREFIX } from "@/lib/instance-settings";
import { usePageVisibility } from "@/lib/page-visibility";
import { queryKeys } from "@/lib/queryKeys";
import { Link, useLocation, useNavigate, useParams } from "@/lib/router";
import { saveDraft } from "@/lib/composer-draft";
import { leadChatHref } from "@/components/MobileEverestButton";
import { teamChatAskPrivatelyDraft, teamChatLabel, teamChatMentionOptions, teamChatQuickAsks } from "@/lib/team-chats";

const THREAD_LIMIT = 200;
const ALERTS_ASKED_KEY = "team-chat-desktop-alerts-asked";

/** Who answers in a group without being asked, in one line under the members. */
export function listeningHint(summary: Pick<TeamChatSummary, "members">): string {
  const listening = summary.members.filter((member) => member.type === "agent" && member.listening).map((member) => member.name);
  const agents = summary.members.filter((member) => member.type === "agent");
  if (!agents.length) return "Add an agent to get help in this chat.";
  if (!listening.length) return "Agents here reply when you mention them by name. Tap an agent's icon to let it join in.";
  const who = listening.length === 1 ? listening[0] : `${listening.slice(0, -1).join(", ")} and ${listening.at(-1)}`;
  const others = agents.length > listening.length ? " Other agents reply when you mention them by name." : "";
  return `${who} ${listening.length === 1 ? "joins" : "join"} in when ${listening.length === 1 ? "it" : "they"} can help.${others}`;
}

/** One direct message or group chat (enableTeamChat). Messages are the chat issue's comments. */
export function TeamChat() {
  const { chatId = "" } = useParams<{ chatId: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const { selectedCompanyId } = useCompany();
  const { enabled, loaded } = useTeamChatEnabled();
  const { setBreadcrumbs } = useBreadcrumbs();
  const { isMobile } = useSidebar();
  const client = useQueryClient();
  const confirm = useConfirm();
  const { pushToast } = useToastActions();
  const [adding, setAdding] = useState(false);
  const [polling, setPolling] = useState(false);
  const [replyTo, setReplyTo] = useState<{ commentId: string; name: string; body: string } | null>(null);
  useEffect(() => setReplyTo(null), [chatId]);
  // What the reader missed, as it stood when they opened the chat (reading it clears the count).
  const [missed, setMissed] = useState<{ chatId: string; count: number } | null>(null);
  const [catchingUp, setCatchingUp] = useState(false);
  const [alertsPermission, setAlertsPermission] = useState(desktopAlertsPermission);
  const [alertsAsked, setAlertsAsked] = useState(() => localStorage.getItem(ALERTS_ASKED_KEY) === "1");
  const { visible } = usePageVisibility();
  const push = usePushNotifications(selectedCompanyId);
  const session = useQuery({ queryKey: queryKeys.auth.session, queryFn: () => authApi.getSession() });
  const userId = session.data?.user?.id ?? session.data?.session?.userId ?? "local-board";
  const chat = useQuery({
    queryKey: queryKeys.teamChats.detail(chatId),
    queryFn: () => teamChatsApi.get(chatId),
    enabled: !!chatId,
  });
  const commentsKey = [...queryKeys.issues.comments(chatId), "team-chat"] as const;
  const comments = useQuery({
    queryKey: commentsKey,
    queryFn: async () => (await issuesApi.listComments(chatId, { order: "desc", limit: THREAD_LIMIT })).reverse(),
    enabled: !!chat.data,
  });
  // Cards agents put in the chat, such as the tasks a group agreed on.
  const interactionsKey = [...queryKeys.issues.comments(chatId), "team-chat-cards"] as const;
  const interactions = useQuery({
    queryKey: interactionsKey,
    queryFn: () => issuesApi.listInteractions(chatId),
    enabled: !!chat.data,
    refetchInterval: visible ? 15_000 : false,
  });
  // Polls: the tallies change as people vote, so they refresh with the messages.
  const pollsKey = [...queryKeys.issues.comments(chatId), "team-chat-polls"] as const;
  // The comment list leaves out metadata, so a group always asks for its polls.
  const polls = useQuery({
    queryKey: pollsKey,
    queryFn: () => teamChatsApi.polls(chatId),
    enabled: !!chat.data && chat.data.kind === "group",
  });
  const hasPolls = (polls.data?.length ?? 0) > 0;
  useEffect(() => {
    if (!hasPolls || !visible) return;
    const timer = setInterval(() => void polls.refetch(), 10_000);
    return () => clearInterval(timer);
  }, [hasPolls, visible, polls.refetch]);
  const pollById = useMemo(() => new Map((polls.data ?? []).map((poll) => [poll.commentId, poll])), [polls.data]);
  // What the group agreed and is still open (tasks, polls, cards), refreshed with the messages.
  const openItems = useQuery({
    queryKey: [...queryKeys.issues.comments(chatId), "team-chat-open-items"] as const,
    queryFn: () => teamChatsApi.openItems(chatId),
    enabled: !!chat.data && chat.data.kind === "group",
    refetchInterval: visible ? 30_000 : false,
  });
  const openItemsKey = [...queryKeys.issues.comments(chatId), "team-chat-open-items"] as const;
  const pinnedIds = useMemo(() => new Set((openItems.data?.pinned ?? []).map((pin) => pin.commentId)), [openItems.data]);
  const setPinned = (commentId: string, pinned: boolean) => {
    void teamChatsApi.pin(chatId, commentId, pinned)
      .then(async (next) => {
        client.setQueryData(openItemsKey, next);
        if (pinned) await client.invalidateQueries({ queryKey: queryKeys.issues.comments(chatId) });
      })
      .catch(() => pushToast({ title: pinned ? "That message did not pin" : "The pin did not come off", body: "Try again in a moment.", tone: "error" }));
  };
  const reactionsKey = [...queryKeys.issues.comments(chatId), "team-chat-reactions"] as const;
  const reactions = useQuery({
    queryKey: reactionsKey,
    queryFn: () => teamChatsApi.reactions(chatId),
    enabled: !!chat.data,
    refetchInterval: visible ? 20_000 : false,
  });
  const reactionsById = useMemo(() => new Map((reactions.data ?? []).map((entry) => [entry.commentId, entry.reactions])), [reactions.data]);
  const agents = useQuery({
    queryKey: queryKeys.agents.list(selectedCompanyId ?? ""),
    queryFn: () => agentsApi.list(selectedCompanyId!),
    enabled: !!selectedCompanyId,
  });
  const directory = useQuery({
    queryKey: queryKeys.access.companyUserDirectory(selectedCompanyId ?? ""),
    queryFn: () => accessApi.listUserDirectory(selectedCompanyId!),
    enabled: !!selectedCompanyId && adding,
  });

  const { liveAgents } = useLiveAgents(selectedCompanyId);
  const typing = liveAgents.find((agent) => agent.runs.some((run) => run.issueId === chatId))?.agentName ?? null;
  const summary = chat.data;
  useEffect(() => {
    if (summary && summary.id === chatId && missed?.chatId !== chatId) setMissed({ chatId, count: summary.unreadCount });
  }, [summary, chatId, missed?.chatId]);
  const label = summary ? teamChatLabel(summary, userId) : "Chat";
  // The header is Messages' thread header: back to the list, face, status, pin and mute.
  const kind = summary?.kind;
  useEffect(() => {
    setBreadcrumbs([
      { label: "Messages", href: "/messages" },
      {
        label,
        leading: kind ? <ConversationAvatar row={{ kind, name: label }} size={32} /> : undefined,
        leadingKey: kind ? `${kind}:${label}` : undefined,
        trailing: <ConversationHeaderActions conversationKey={chatConversationKey(chatId)} />,
        trailingKey: `conversation:${chatId}`,
      },
    ]);
  }, [label, kind, chatId, setBreadcrumbs]);

  // Reading the chat clears its unread count; a chat left open in a hidden tab is not being read.
  const lastCommentId = comments.data?.at(-1)?.id;
  useEffect(() => {
    if (!summary || !lastCommentId || !visible) return;
    void issuesApi.markRead(summary.id).then(() => client.invalidateQueries({ queryKey: queryKeys.teamChats.all }));
  }, [summary?.id, lastCommentId, visible, client]);

  const agentMap = useMemo(() => new Map((agents.data ?? []).map((agent) => [agent.id, agent])), [agents.data]);
  const names = useMemo(() => new Map((summary?.members ?? []).map((member) => [member.id, member.name])), [summary?.members]);
  const senderName = useCallback(
    (comment: IssueComment) =>
      comment.authorAgentId
        ? names.get(comment.authorAgentId) ?? agentMap.get(comment.authorAgentId)?.name ?? "Agent"
        : comment.authorType === "system" && !comment.authorUserId
          ? (() => { const guest = parseTeamChatGuest(comment.body); return guest ? `${guest.name} (WhatsApp)` : "System"; })()
          : comment.authorUserId === userId
            ? "You"
            : names.get(comment.authorUserId ?? "") ?? "Former member",
    [agentMap, names, userId],
  );
  const mentions = useMemo(() => teamChatMentionOptions(summary?.members ?? [], userId), [summary?.members, userId]);

  const updateSummary = (next: TeamChatSummary) => {
    client.setQueryData(queryKeys.teamChats.detail(next.id), next);
    void client.invalidateQueries({ queryKey: queryKeys.teamChats.all });
  };
  const closeAlertsPrompt = () => {
    localStorage.setItem(ALERTS_ASKED_KEY, "1");
    setAlertsAsked(true);
  };
  // Web Push reaches a hidden or closed tab; without it, alerts show only while the app is open.
  const turnOnAlerts = async () => {
    if (push.state === "off") await push.enable();
    else await window.Notification.requestPermission();
    setAlertsPermission(desktopAlertsPermission());
    closeAlertsPrompt();
  };

  if (!loaded || chat.isPending) return <p className="text-sm text-muted-foreground">Loading chat…</p>;
  if (!enabled && !summary) {
    return (
      <p className="text-sm text-muted-foreground">
        Team Chat is off. Turn it on in{" "}
        <Link to={`${INSTANCE_SETTINGS_PATH_PREFIX}/experimental`} className="font-medium text-foreground underline underline-offset-4">
          Experimental settings
        </Link>
        .
      </p>
    );
  }
  if (chat.error) return <ErrorState error={chat.error} title="We could not open this chat" onRetry={() => void chat.refetch()} />;
  if (!summary) return <p className="text-sm text-muted-foreground">This chat no longer exists, or you are not a member of it.</p>;

  const group = summary.kind === "group";
  const memberIds = new Set(summary.members.map((member) => `${member.type}:${member.id}`));
  const labels = buildCompanyUserLabelMap(directory.data?.users);
  const people = (directory.data?.users ?? [])
    .filter((entry) => entry.status === "active" && !memberIds.has(`user:${entry.principalId}`))
    .map((entry) => ({ id: entry.principalId, name: labels.get(entry.principalId) ?? entry.principalId }));
  // The agent that catches people up: the one listening in, else the first agent here.
  const helper = summary.members.find((member) => member.type === "agent" && member.listening)
    ?? summary.members.find((member) => member.type === "agent");
  const missedCount = missed?.chatId === summary.id ? missed.count : 0;
  const offerCatchUp = group && helper && missedCount >= TEAM_CHAT_CATCH_UP_MIN_UNREAD;
  const catchUp = async () => {
    if (!helper || catchingUp) return;
    setCatchingUp(true);
    try {
      await issuesApi.addComment(summary.id, teamChatCatchUpMessage(helper, missedCount));
      setMissed({ chatId: summary.id, count: 0 });
      await client.invalidateQueries({ queryKey: queryKeys.issues.comments(summary.id) });
    } catch {
      pushToast({ title: "Could not ask for a catch-up", body: "Try again in a moment.", tone: "error" });
    } finally {
      setCatchingUp(false);
    }
  };
  const helperAgent = helper ? agentMap.get(helper.id) ?? null : null;
  const addableAgents = (agents.data ?? [])
    .filter((agent) => isAgentTaskTarget(agent) && !memberIds.has(`agent:${agent.id}`))
    .map((agent) => ({ id: agent.id, name: agent.name }));

  return (
    <div className={isMobile ? "flex w-full flex-col gap-4" : "-mt-2 flex h-full min-h-0 w-full flex-col"}>
      {/* Phone: it sticks under the app's top bar (back and the chat's name), never over it.
          Desktop: the chat fills the pane like the agent chats. The members strip sits on the
          page's own background and the messages scroll below it, so it needs no solid band. */}
      <header
        className={
          isMobile
            ? "sticky top-(--mobile-ptr-top) z-sticky -mx-4 -mt-2 flex flex-col gap-2 border-b border-border bg-background px-4 pb-3 pt-2"
            : "flex shrink-0 flex-col gap-2 border-b border-border pb-3"
        }
      >
        <div className={isMobile ? "flex items-center justify-between gap-2" : "flex items-start justify-between gap-2"}>
          <ul
            aria-label="Members"
            data-tour="team-chat-members"
            className={
              // Phones: one row that scrolls sideways, so the header stays short and the messages keep the screen.
              isMobile
                ? "flex min-w-0 flex-1 flex-nowrap items-center gap-1.5 overflow-x-auto [scrollbar-width:none] [&>li]:shrink-0"
                : "flex flex-wrap items-center gap-1.5"
            }
          >
            {summary.members.map((member) => (
              <li
                key={`${member.type}:${member.id}`}
                className="flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs text-muted-foreground"
              >
                {member.type === "agent" && group ? (
                  <button
                    type="button"
                    aria-pressed={member.listening === true}
                    aria-label={member.listening ? `${member.name} joins in when it can help. Make it reply only when mentioned` : `Let ${member.name} join in when it can help`}
                    title={member.listening ? "Joins in when it can help. Tap to make it reply only when mentioned." : "Replies only when mentioned. Tap to let it join in when it can help."}
                    className={`-ml-0.5 rounded-full p-0.5 hover:bg-accent focus-visible:outline-none focus-visible:ring-(length:--rad-3) focus-visible:ring-ring ${member.listening ? "text-primary" : ""}`}
                    onClick={() => {
                      void teamChatsApi.setListening(summary.id, member.id, !member.listening).then(updateSummary).catch(() =>
                        pushToast({ title: `Could not change ${member.name}`, body: "Try again in a moment.", tone: "error" }),
                      );
                    }}
                  >
                    {member.listening ? <Sparkles aria-hidden="true" className="size-3" /> : <Bot aria-hidden="true" className="size-3" />}
                  </button>
                ) : member.type === "agent" ? <Bot aria-hidden="true" className="size-3" /> : <User aria-hidden="true" className="size-3" />}
                <span>{member.id === userId ? "You" : member.name}</span>
                {group && member.id !== userId && (
                  <button
                    type="button"
                    aria-label={`Remove ${member.name}`}
                    className="-mr-1 rounded-full p-0.5 hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-(length:--rad-3) focus-visible:ring-ring"
                    onClick={async () => {
                      const confirmed = await confirm({
                        title: `Remove ${member.name} from this chat?`,
                        description: "They stop seeing new messages here. You can add them back later.",
                        confirmLabel: "Remove",
                        tone: "destructive",
                      });
                      if (!confirmed) return;
                      void teamChatsApi.removeMember(summary.id, member.type, member.id).then(updateSummary).catch(() =>
                        pushToast({ title: `Could not remove ${member.name}`, body: "Try again in a moment.", tone: "error" }),
                      );
                    }}
                  >
                    <X aria-hidden="true" className="size-3" />
                  </button>
                )}
              </li>
            ))}
            {group && (
              <li>
                <Button type="button" variant="ghost" size="sm" className="h-6 gap-1 px-2 text-xs" onClick={() => setAdding(true)}>
                  <UserPlus aria-hidden="true" className="size-3" />
                  Add
                </Button>
              </li>
            )}
            {group && (
              <li>
                <Button type="button" variant="ghost" size="sm" className="h-6 gap-1 px-2 text-xs" onClick={() => setPolling(true)}>
                  <Vote aria-hidden="true" className="size-3" />
                  Poll
                </Button>
              </li>
            )}
          </ul>
          <FeatureTour tour={TEAM_CHAT_TOUR} onClose={scrollTeamChatToLatest} />
        </div>
        {/* Phones keep the sticky header short: the sparkle on an agent says who joins in. */}
        {group && !isMobile && <p className="text-xs text-muted-foreground">{listeningHint(summary)}</p>}
        {group && openItems.data?.pinned?.length ? <TeamChatPinned pinned={openItems.data.pinned} onUnpin={(id) => setPinned(id, false)} /> : null}
        {group && openItems.data ? <TeamChatOpenItems items={openItems.data} /> : null}
        {offerCatchUp && (
          <div role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
            <Sparkles aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
            <span className="min-w-0 truncate">{missedCount} new messages since you were last here</span>
            <Button type="button" variant="outline" size="sm" className="ml-auto h-6 shrink-0 px-2 text-xs" disabled={catchingUp} onClick={() => void catchUp()}>
              {helper.name}, catch me up
            </Button>
            <Button type="button" variant="ghost" size="icon" className="size-6 shrink-0" aria-label="Not now" title="Not now" onClick={() => setMissed({ chatId: summary.id, count: 0 })}>
              <X aria-hidden="true" className="size-3.5" />
            </Button>
          </div>
        )}
        {alertsPermission === "default" && !alertsAsked && (
          <div role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
            <Bell aria-hidden="true" className="size-3.5 shrink-0" />
            <span className="min-w-0 truncate">
              {summary.muted ? "Alert me here when @mentioned" : "Alert me here for new messages"}
            </span>
            <Button type="button" variant="outline" size="sm" className="ml-auto h-6 shrink-0 px-2 text-xs" onClick={() => void turnOnAlerts()}>
              Turn on
            </Button>
            <Button type="button" variant="ghost" size="icon" className="size-6 shrink-0" aria-label="Not now" title="Not now" onClick={closeAlertsPrompt}>
              <X aria-hidden="true" className="size-3.5" />
            </Button>
          </div>
        )}
      </header>
      {comments.error ? (
        <ErrorState
          error={comments.error}
          title="Messages did not load"
          onRetry={() => void comments.refetch()}
          retrying={comments.isFetching}
          compact
        />
      ) : null}
      <div data-tour="team-chat-thread" className={isMobile ? undefined : "flex min-h-0 flex-1 flex-col"}>
        <TeamChatThread
          comments={comments.data ?? []}
          currentUserId={userId}
          typing={typing}
          issueId={chatId}
          agentMap={agentMap}
          senderName={senderName}
          companyId={selectedCompanyId}
          mentions={mentions}
          draftKey={`team-chat-draft:${summary.id}`}
          composerDisabledReason={enabled ? null : "Team Chat is off, so new messages cannot be sent."}
          imageUploadHandler={
            selectedCompanyId
              ? async (file) => (await issuesApi.uploadAttachment(selectedCompanyId, summary.id, file)).contentPath
              : undefined
          }
          interactions={interactions.data}
          renderInteraction={(interaction) => (
            <TaskChatCompactInteractionCard
              interaction={interaction}
              agentMap={agentMap}
              currentUserId={userId}
              onAcceptInteraction={async (target, selectedClientKeys, selectedOptionIds) => {
                await issuesApi.acceptInteraction(summary.id, target.id, { selectedClientKeys, selectedOptionIds });
                await client.invalidateQueries({ queryKey: interactionsKey });
              }}
              onRejectInteraction={async (target, reason) => {
                await issuesApi.rejectInteraction(summary.id, target.id, reason);
                await client.invalidateQueries({ queryKey: interactionsKey });
              }}
            />
          )}
          renderMessageBody={(message, own) => {
            const poll = pollById.get(message.id);
            if (!poll) return null;
            return (
              <TeamChatPollCard
                poll={poll}
                own={own}
                onVote={async (optionIds) => {
                  try {
                    client.setQueryData(pollsKey, await teamChatsApi.vote(summary.id, message.id, optionIds));
                    await client.invalidateQueries({ queryKey: queryKeys.issues.comments(summary.id) });
                  } catch {
                    pushToast({ title: "Your vote did not go through", body: "Try again in a moment.", tone: "error" });
                  }
                }}
              />
            );
          }}
          renderMessageFooter={(message, own) => {
            if (message.authorType === "system" && !message.authorUserId && !message.authorAgentId && !parseTeamChatGuest(message.body)) return null;
            return (
              <TeamChatReactions
                reactions={reactionsById.get(message.id)}
                own={own}
                alwaysShowPicker={isMobile}
                askPrivately={group && helperAgent && !(message.authorAgentId === helperAgent.id && !message.authorUserId) ? {
                  agentName: helperAgent.name,
                  onAsk: () => {
                    if (!selectedCompanyId || !userId) return;
                    const said = parseTeamChatGuest(message.body)?.text ?? message.body;
                    const quoted = parseTeamChatReply(said)?.text ?? said;
                    saveDraft(
                      `paperclip:agent-chat-draft:${selectedCompanyId}:${userId}:${helperAgent.id}`,
                      teamChatAskPrivatelyDraft({ name: senderName(message), chatTitle: summary.title, href: `${location.pathname}#comment-${message.id}`, body: quoted }),
                    );
                    navigate(leadChatHref(helperAgent));
                  },
                } : undefined}
                pin={group ? { pinned: pinnedIds.has(message.id), onToggle: () => setPinned(message.id, !pinnedIds.has(message.id)) } : undefined}
                onReply={() => { const said = parseTeamChatGuest(message.body)?.text ?? message.body; setReplyTo({ commentId: message.id, name: senderName(message), body: parseTeamChatReply(said)?.text ?? said }); }}
                onToggle={(emoji) => {
                  void teamChatsApi.react(summary.id, message.id, emoji)
                    .then((next) => client.setQueryData(reactionsKey, next))
                    .catch(() => pushToast({ title: "Your reaction did not go through", body: "Try again in a moment.", tone: "error" }));
                }}
              />
            );
          }}
          replyTo={replyTo ? { name: replyTo.name, snippet: teamChatSnippet(replyTo.body, 100) } : null}
          onCancelReply={() => setReplyTo(null)}
          quickAsks={group && helper ? teamChatQuickAsks(helper.name) : undefined}
          onSend={async (typed) => {
            const body = replyTo ? teamChatReplyBody(replyTo, typed) : typed;
            // "/poll Question | Option | Option" starts a poll instead of sending the text.
            const poll = group ? parseTeamChatPollCommand(typed) : null;
            if (poll) {
              await teamChatsApi.createPoll(summary.id, poll);
              await client.invalidateQueries({ queryKey: queryKeys.issues.comments(summary.id) });
              return;
            }
            await issuesApi.addComment(summary.id, body);
            setReplyTo(null);
            await client.invalidateQueries({ queryKey: queryKeys.issues.comments(summary.id) });
          }}
        />
      </div>
      <NewPollDialog
        open={polling}
        onOpenChange={setPolling}
        onSubmit={async (poll) => {
          await teamChatsApi.createPoll(summary.id, poll);
          await client.invalidateQueries({ queryKey: queryKeys.issues.comments(summary.id) });
        }}
      />
      <NewTeamChatDialog
        mode="add"
        open={adding}
        onOpenChange={setAdding}
        people={people}
        agents={addableAgents}
        onSubmit={async (input: NewTeamChatInput) => {
          if (input.mode !== "add") return;
          updateSummary(await teamChatsApi.addMembers(summary.id, { userIds: input.userIds, agentIds: input.agentIds }));
        }}
      />
    </div>
  );
}
