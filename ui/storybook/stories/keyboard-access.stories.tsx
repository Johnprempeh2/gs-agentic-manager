import type { Meta, StoryObj } from "@storybook/react-vite";
import { Bot, CircleDot, Zap } from "lucide-react";
import { EntityRow } from "@/components/EntityRow";
import { MetricCard } from "@/components/MetricCard";
import { Button } from "@/components/ui/button";

/**
 * GRE-7059: the no-link fallbacks of EntityRow and MetricCard take an onClick
 * only. They used to be plain divs that Tab skipped; they now carry the button
 * role, a tab stop and Enter/Space activation. Press Tab in the canvas to see
 * the shared focus ring land on each row and card in turn.
 */
const meta = {
  title: "Components/Keyboard access",
  parameters: { layout: "padded" },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

const noop = () => {};

export const ClickableRows: Story = {
  name: "EntityRow (onClick, no link)",
  render: () => (
    <div className="max-w-2xl rounded-md border border-border bg-background text-foreground">
      <EntityRow identifier="PAP-101" title="Build agent heartbeat system" subtitle="Assigned to Mica" onClick={noop} />
      <EntityRow
        identifier="PAP-102"
        title="Add cost tracking dashboard"
        subtitle="Due Friday"
        onClick={noop}
        trailing={
          <Button variant="outline" size="sm" onClick={noop}>
            Open
          </Button>
        }
      />
      <EntityRow identifier="PAP-103" title="Review the charging dock design" onClick={noop} selected />
    </div>
  ),
};

export const ClickableCards: Story = {
  name: "MetricCard (onClick, no link)",
  render: () => (
    <div className="grid max-w-3xl grid-cols-1 gap-3 sm:grid-cols-3">
      <MetricCard icon={Bot} value={12} label="Active agents" description="+3 this week" onClick={noop} />
      <MetricCard icon={CircleDot} value={48} label="Open issues" onClick={noop} />
      <MetricCard icon={Zap} value="99.9%" label="Uptime" onClick={noop} />
    </div>
  ),
};
