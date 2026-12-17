import type { Meta, StoryObj } from "@storybook/react-vite";
import type { DailyBrief } from "@greatstone/shared";
import { DailyBriefView } from "@/components/DailyBrief";

const now = new Date(2026, 11, 17, 8, 10);
const since = new Date(2026, 11, 16, 18, 42).toISOString();
const task = (identifier: string, title: string) => ({ id: identifier, identifier, title });

const busy: DailyBrief = {
  companyId: "company-1",
  localDate: "2026-12-17",
  since,
  brief: {
    needsYou: {
      count: 4,
      items: [
        task("GRE-812", "Approve the Q1 price list"),
        task("GRE-845", "Pick a date for the client workshop"),
        task("GRE-861", "Sign off the new onboarding email"),
      ],
    },
    finished: {
      count: 5,
      items: [
        task("GRE-790", "Draft the renewal proposal"),
        task("GRE-802", "Import last month's invoices"),
        task("GRE-806", "Fix the phone layout of the calendar"),
        task("GRE-811", "Write the weekly report"),
        task("GRE-819", "Tidy the sales pipeline stages"),
      ],
    },
    stuck: {
      count: 2,
      items: [task("GRE-770", "Connect the accounting system"), task("GRE-781", "Book the photographer")],
    },
  },
};

const quiet: DailyBrief = {
  ...busy,
  brief: { needsYou: { count: 0, items: [] }, finished: { count: 0, items: [] }, stuck: { count: 0, items: [] } },
};

const nothingStuck: DailyBrief = { ...busy, brief: { ...busy.brief!, stuck: { count: 0, items: [] } } };

function Phone({ brief }: { brief: DailyBrief }) {
  return (
    <div className="min-h-screen bg-background p-4 text-foreground">
      <DailyBriefView brief={brief} now={now} onDismiss={() => {}} onCatchUp={() => {}} />
    </div>
  );
}

const meta = {
  title: "Components/Daily brief",
  parameters: { layout: "fullscreen" },
  globals: { viewport: { value: "mobile1", isRotated: false } },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Busy: Story = { render: () => <Phone brief={busy} /> };
export const NothingStuck: Story = { render: () => <Phone brief={nothingStuck} /> };
export const Quiet: Story = { render: () => <Phone brief={quiet} /> };
