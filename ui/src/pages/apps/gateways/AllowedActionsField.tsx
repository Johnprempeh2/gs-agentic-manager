import type { ToolMcpGatewayTokenAction } from "@greatstone/shared";
import { Checkbox } from "@/components/ui/checkbox";
import { ISSUABLE_TOKEN_ACTIONS, toggleTokenAction } from "./gateway-helpers";

export function AllowedActionsField({
  value,
  onChange,
  label = "Allowed actions",
}: {
  value: ToolMcpGatewayTokenAction[];
  onChange: (next: ToolMcpGatewayTokenAction[]) => void;
  label?: string;
}) {
  return (
    <fieldset className="space-y-1.5 text-sm">
      <legend className="text-xs font-medium text-muted-foreground">{label}</legend>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {ISSUABLE_TOKEN_ACTIONS.map((action) => {
          const checked = value.includes(action);
          // The last action stays on: a token must be allowed to do something.
          const locked = checked && value.length === 1;
          return (
            <label key={action} className="flex items-center gap-2 font-mono text-xs text-foreground">
              <Checkbox
                checked={checked}
                disabled={locked}
                aria-label={action}
                onCheckedChange={(next) => onChange(toggleTokenAction(value, action, next === true))}
              />
              {action}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
