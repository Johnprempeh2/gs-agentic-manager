import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { agentChartSchema } from "@greatstone/shared";
import { errorHandler } from "../middleware/index.js";
import { agentChartRoutes } from "../routes/agent-charts.js";
import { chartSvg, formatValue, niceTicks, renderChartPng } from "../services/agent-charts.js";

describe("charts for chat", () => {
  it("picks round axis ticks and short value labels", () => {
    expect(niceTicks(0, 23_417)).toEqual([0, 5000, 10000, 15000, 20000, 25000]);
    expect(formatValue(42_500, { unit: "£", unitPosition: "before" })).toBe("£42.5k");
    expect(formatValue(12, { unit: "%", unitPosition: "after" })).toBe("12%");
  });

  it("draws bars with labels, escapes text and needs one value per label", () => {
    const chart = agentChartSchema.parse({ title: "Revenue <by> month", labels: ["Sep", "Oct", "Nov"], series: [{ name: "Revenue", values: [12000, 18000, 26000] }], unit: "£" });
    const svg = chartSvg(chart);
    expect(svg).toContain("Revenue &lt;by&gt; month");
    expect(svg).toContain("£26k");
    expect(agentChartSchema.safeParse({ title: "x", labels: ["a", "b"], series: [{ name: "s", values: [1] }] }).success).toBe(false);
  });

  it("returns a PNG to an agent", async () => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { (req as any).actor = { type: "agent", agentId: "a", companyId: "c" }; next(); });
    app.use("/api", agentChartRoutes());
    app.use(errorHandler);
    const res = await request(app).post("/api/agents/me/charts").send({ kind: "line", title: "Leads", labels: ["W1", "W2", "W3"], series: [{ name: "Leads", values: [3, 7, 5] }, { name: "Won", values: [1, 2, 2] }] }).buffer(true);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("image/png");
    expect(res.body.subarray(1, 4).toString()).toBe("PNG");
  });

  it("renders", async () => {
    const png = await renderChartPng(agentChartSchema.parse({ title: "Pipeline by stage", subtitle: "Open deals, 11 Dec", labels: ["Lead", "Qualified", "Proposal", "Negotiation"], series: [{ name: "Value", values: [42000, 31000, 58000, 22000] }], unit: "£" }));
    if (process.env.CHART_OUT) (await import("node:fs")).writeFileSync(process.env.CHART_OUT, png);
    expect(png.length).toBeGreaterThan(1000);
  });
});
