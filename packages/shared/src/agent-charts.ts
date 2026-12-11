import { z } from "zod";

/**
 * Charts for chat (ideas lab, 11 Dec 2026): "how much did we make in November?"
 * gets a picture, not a paragraph. An agent posts the numbers; the server
 * draws a clean PNG the agent attaches to its reply, so it lands in Messages
 * and on the phone as an image.
 */
export const agentChartSchema = z
  .object({
    kind: z.enum(["bar", "line"]).default("bar"),
    title: z.string().trim().min(1).max(120),
    /** One line under the title, such as the period or the source. */
    subtitle: z.string().trim().max(160).optional(),
    labels: z.array(z.string().trim().max(24)).min(1).max(24),
    series: z
      .array(z.object({ name: z.string().trim().min(1).max(40), values: z.array(z.number().finite()) }))
      .min(1)
      .max(4),
    /** Prefix for values, such as "£", or suffix such as "%" (put a space first for words: " leads"). */
    unit: z.string().max(12).optional(),
    unitPosition: z.enum(["before", "after"]).default("before"),
  })
  .superRefine((value, ctx) => {
    value.series.forEach((series, index) => {
      if (series.values.length !== value.labels.length) {
        ctx.addIssue({ code: "custom", path: ["series", index, "values"], message: "Each series needs one value per label" });
      }
    });
  });
export type AgentChart = z.infer<typeof agentChartSchema>;
