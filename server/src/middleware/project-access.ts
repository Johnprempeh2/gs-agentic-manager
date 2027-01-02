import type { RequestHandler } from "express";
import type { Db } from "@greatstone/db";
import { userCanSeeProject } from "../services/project-access.js";

/**
 * Gives each request `req.canSeeProject`, used by `getAccessibleResource` and
 * list routes to honour restricted projects. Answers are memoized for the
 * life of the request, so a list of tasks in one project costs one query.
 */
export function projectAccessRequestHelper(db: Db): RequestHandler {
  return (req, _res, next) => {
    const cache = new Map<string, Promise<boolean>>();
    req.canSeeProject = (companyId, projectId, userId) => {
      const key = `${companyId}:${projectId}:${userId}`;
      let answer = cache.get(key);
      if (!answer) {
        answer = userCanSeeProject(db, companyId, projectId, userId);
        cache.set(key, answer);
      }
      return answer;
    };
    next();
  };
}
