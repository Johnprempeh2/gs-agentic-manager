import { Router, type Request } from "express";
import type { Db } from "@greatstone/db";
import {
  catalogTeamInstallSchema,
  catalogTeamListQuerySchema,
  catalogTeamPreviewSchema,
} from "@greatstone/shared";
import { validate } from "../middleware/validate.js";
import { accessService, instanceSettingsService } from "../services/index.js";
import {
  catalogTeamMatchesFilter,
  getCatalogTeamOrThrow,
  listCatalogTeams,
  readCatalogTeamFile,
  teamsCatalogService,
  type CatalogTeamSourcePolicy,
} from "../services/teams-catalog.js";
import { conflict, forbidden, notFound } from "../errors.js";
import { assertAuthenticated, assertCompanyAccess, getActorInfo } from "./authz.js";

export function teamsCatalogRoutes(db: Db) {
  const router = Router();
  const access = accessService(db);
  const svc = teamsCatalogService(db);
  const instanceSettings = instanceSettingsService(db);

  async function catalogFilter() {
    return (await instanceSettings.getGeneral()).teamCatalogFilter;
  }

  // A team hidden by the instance filter (GRE-427) reads as absent everywhere:
  // listing, detail, files, preview and install.
  async function assertCatalogTeamOffered(catalogRef: string) {
    const team = await getCatalogTeamOrThrow(catalogRef);
    if (!catalogTeamMatchesFilter(team, await catalogFilter())) {
      throw notFound("Catalog team not found");
    }
    return team;
  }

  function firstQueryString(value: unknown): string | undefined {
    if (typeof value === "string") return value;
    if (Array.isArray(value) && typeof value[0] === "string") return value[0];
    return undefined;
  }

  // Upstream #27097: the installed list and preview need company scope read, so a
  // low-trust, skill-test or task-bridge key cannot use them.
  async function assertCanReadCompanyCatalogScope(req: Request, companyId: string) {
    assertCompanyAccess(req, companyId);
    const decision = await access.decide({
      actor: req.actor,
      action: "company_scope:read",
      resource: { type: "company", companyId },
    });
    if (!decision.allowed) {
      throw forbidden(decision.explanation);
    }
  }

  function assertActorCanUseSourcePolicy(req: Request, sourcePolicy: CatalogTeamSourcePolicy | null | undefined) {
    if (
      req.actor.type === "agent"
      && (sourcePolicy?.allowExternalSources || sourcePolicy?.allowUnpinnedOptionalSources || sourcePolicy?.allowLocalPathSources)
    ) {
      throw forbidden("Agents cannot override catalog team source policy.");
    }
  }

  // `action` is what the caller wants to do. With add mode `request` (GRE-434),
  // a client board user may only ask; the instance admin (Greatstone operator)
  // can still install directly (GRE-668). Agents need the `agents:create`
  // access decision (upstream #27097) and may only ask too (GRE-9775).
  async function assertCanInstallCatalogTeam(
    req: Request,
    companyId: string,
    action: "install" | "request",
  ) {
    assertCompanyAccess(req, companyId);

    if (req.actor.type === "board") {
      if (req.actor.source === "local_implicit" || req.actor.isInstanceAdmin) return;
      const allowed = await access.canUser(companyId, req.actor.userId, "agents:create");
      if (!allowed) {
        throw forbidden("Missing permission: agents:create");
      }
      await assertAddModeAllows(action);
      return;
    }

    const decision = await access.decide({
      actor: req.actor,
      action: "agents:create",
      resource: { type: "company", companyId },
    });
    if (!decision.allowed) {
      throw forbidden(decision.explanation);
    }
    await assertAddModeAllows(action);
  }

  async function assertAddModeAllows(action: "install" | "request") {
    if (action === "install" && (await instanceSettings.getGeneral()).teamCatalogAddMode === "request") {
      throw forbidden("This instance adds catalogue teams on request. Use request instead.");
    }
  }

  router.get("/teams/catalog", async (req, res) => {
    assertAuthenticated(req);
    const query = catalogTeamListQuerySchema.parse({
      kind: firstQueryString(req.query.kind),
      category: firstQueryString(req.query.category),
      q: firstQueryString(req.query.q),
    });
    const filter = await catalogFilter();
    res.json(await listCatalogTeams(filter === "all" ? query : { ...query, filter }));
  });

  router.get("/teams/catalog/:catalogId/files", async (req, res) => {
    assertAuthenticated(req);
    const catalogRef = firstQueryString(req.query.ref) ?? (req.params.catalogId as string);
    const relativePath = firstQueryString(req.query.path) ?? "TEAM.md";
    await assertCatalogTeamOffered(catalogRef);
    res.json(await readCatalogTeamFile(catalogRef, relativePath));
  });

  router.get("/teams/catalog/:catalogId", async (req, res) => {
    assertAuthenticated(req);
    const catalogRef = firstQueryString(req.query.ref) ?? (req.params.catalogId as string);
    res.json(await assertCatalogTeamOffered(catalogRef));
  });

  router.get("/companies/:companyId/teams/catalog/installed", async (req, res) => {
    const companyId = req.params.companyId as string;
    await assertCanReadCompanyCatalogScope(req, companyId);
    res.json(await svc.listInstalledCatalogTeams(companyId));
  });

  router.post(
    "/companies/:companyId/teams/catalog/:catalogId/preview",
    validate(catalogTeamPreviewSchema),
    async (req, res) => {
      const companyId = req.params.companyId as string;
      const catalogRef = firstQueryString(req.query.ref) ?? (req.params.catalogId as string);
      await assertCanReadCompanyCatalogScope(req, companyId);
      assertActorCanUseSourcePolicy(req, req.body.sourcePolicy);
      await assertCatalogTeamOffered(catalogRef);
      const result = await svc.previewCatalogTeamImport(companyId, catalogRef, {
        ...req.body,
        actor: getActorInfo(req),
      });
      res.json(result);
    },
  );

  router.post(
    "/companies/:companyId/teams/catalog/:catalogId/install",
    validate(catalogTeamInstallSchema),
    async (req, res) => {
      const companyId = req.params.companyId as string;
      const catalogRef = firstQueryString(req.query.ref) ?? (req.params.catalogId as string);
      await assertCanInstallCatalogTeam(req, companyId, "install");
      assertActorCanUseSourcePolicy(req, req.body.sourcePolicy);
      await assertCatalogTeamOffered(catalogRef);
      const result = await svc.installCatalogTeam(companyId, catalogRef, {
        ...req.body,
        actor: getActorInfo(req),
      });
      res.status(201).json(result);
    },
  );

  // "Ask Greatstone to add" (GRE-434): with add mode `request`, the board asks
  // for a team through an approval card. Same permission check as install.
  router.post("/companies/:companyId/teams/catalog/:catalogId/request", async (req, res) => {
    const companyId = req.params.companyId as string;
    const catalogRef = firstQueryString(req.query.ref) ?? (req.params.catalogId as string);
    await assertCanInstallCatalogTeam(req, companyId, "request");
    const team = await assertCatalogTeamOffered(catalogRef);
    if ((await instanceSettings.getGeneral()).teamCatalogAddMode !== "request") {
      throw conflict("This instance installs catalogue teams directly. Use install instead.");
    }
    const { approval, created } = await svc.requestCatalogTeam(companyId, team, getActorInfo(req));
    res.status(created ? 201 : 200).json(approval);
  });

  return router;
}
