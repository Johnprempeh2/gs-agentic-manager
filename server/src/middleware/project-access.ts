import type { RequestHandler } from "express";
import type { Db } from "@greatstone/db";
import {
  agentRunProjectViewer,
  combineProjectViewers,
  viewerCanSeeProject,
  type ProjectViewer,
} from "../services/project-access.js";
import { projectViewerUserId } from "../routes/authz.js";

/**
 * Gives each request `req.projectViewer` and `req.canSeeProject`, used by
 * shared route helpers and list routes to honour restricted projects. A
 * person sees what their access list allows; an agent run also follows where
 * it runs (a person's chat, a group chat, or work of its own). Answers are
 * memoized for the life of the request.
 */
export function projectAccessRequestHelper(db: Db): RequestHandler {
  return (req, _res, next) => {
    const viewers = new Map<string, Promise<ProjectViewer | null>>();
    const answers = new Map<string, Promise<boolean>>();
    req.projectViewer = (companyId) => {
      let viewer = viewers.get(companyId);
      if (!viewer) {
        viewer = (async () => {
          const person = projectViewerUserId(req, companyId);
          if (req.actor.type !== "agent" || !req.actor.agentId) return person ? { userIds: [person], agentId: null } : null;
          if (req.actor.companyId !== companyId) return person ? { userIds: [person], agentId: null } : null;
          const run = await agentRunProjectViewer(db, { companyId, agentId: req.actor.agentId, runId: req.actor.runId });
          return combineProjectViewers(person, run);
        })();
        viewers.set(companyId, viewer);
      }
      return viewer;
    };
    req.canSeeProject = (companyId, projectId) => {
      const key = `${companyId}:${projectId}`;
      let answer = answers.get(key);
      if (!answer) {
        answer = req.projectViewer!(companyId).then((viewer) => viewerCanSeeProject(db, companyId, projectId, viewer));
        answers.set(key, answer);
      }
      return answer;
    };
    next();
  };
}
