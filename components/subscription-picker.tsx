import { Checkbox } from "@/components/ui/checkbox";
import { getSubscriptionGroups, type SubscriptionChannel } from "@/lib/subscriptions";

type SubscriptionPickerProps = {
  channel: SubscriptionChannel;
  name: string;
  legend: string;
  description: string;
  defaultSelected?: readonly string[] | null;
};

// Renders inside an .admin-form so it shares the component checkbox styling.
export function SubscriptionPicker({ channel, name, legend, description, defaultSelected }: SubscriptionPickerProps) {
  return <fieldset className="admin-component-fieldset subscription-picker">
    <legend>{legend}</legend>
    <p>{description}</p>
    {getSubscriptionGroups(channel).map((group) => <div className="subscription-group" key={group.key} role="group" aria-label={group.name}>
      <span className="subscription-group-title">{group.name}</span>
      <div className="admin-component-options">{group.options.map((option) => <label key={option.key} className="admin-component-option">
        <Checkbox name={name} value={option.key} defaultChecked={defaultSelected?.includes(option.key) ?? false} aria-label={option.label} />
        <span>{option.name}</span>
      </label>)}</div>
    </div>)}
  </fieldset>;
}
