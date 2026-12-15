import { getServiceComponents, legacyPaymentComponent, legacyQrisComponent, paymentComponentKeys, skippedComponentKeys } from "@/lib/components";
import { services } from "@/lib/services";

// Subscription keys are monitor keys. A service with sub components uses its own key for
// its website ("Situs ..."); a service without sub components is subscribed as a whole.
// The RSS feed offers every component, including ones whose checks are skipped, because
// administrators can still publish information about them. WhatsApp only offers monitors
// that can raise alerts.
export type SubscriptionChannel = "feed" | "alerts";
export type SubscriptionOption = { key: string; name: string; label: string; serviceKey: string };
export type SubscriptionGroup = { key: string; name: string; options: SubscriptionOption[] };

export function getSubscriptionGroups(channel: SubscriptionChannel): SubscriptionGroup[] {
  const groups: SubscriptionGroup[] = [];
  const standalone: SubscriptionOption[] = [];
  for (const service of services) {
    const children = getServiceComponents(service.key);
    if (!children.length) {
      standalone.push({ key: service.key, name: service.name, label: service.name, serviceKey: service.key });
      continue;
    }
    groups.push({
      key: service.key,
      name: service.name,
      options: [
        { key: service.key, name: `Situs ${service.name}`, label: `Situs ${service.name}`, serviceKey: service.key },
        ...children.filter((component) => channel === "feed" || !skippedComponentKeys.includes(component.key)).map((component) => ({
          key: component.key, name: component.name, label: `${service.name} · ${component.name}`, serviceKey: service.key,
        })),
      ],
    });
  }
  if (standalone.length) groups.push({ key: "standalone", name: "Layanan lainnya", options: standalone });
  return groups;
}

export function getSubscriptionOptions(channel: SubscriptionChannel) {
  return getSubscriptionGroups(channel).flatMap((group) => group.options);
}

/**
 * Returns the selected keys in display order, null when nothing (or everything) is selected,
 * which means "every component, including ones added later", or undefined for an unknown key.
 */
export function parseSubscriptionKeys(values: readonly unknown[], channel: SubscriptionChannel): string[] | null | undefined {
  const options = getSubscriptionOptions(channel);
  const keys = values.flatMap((value) => String(value).split(",")).map((value) => value.trim()).filter(Boolean);
  if (keys.some((key) => !options.some((option) => option.key === key))) return undefined;
  const selected = options.filter((option) => keys.includes(option.key)).map((option) => option.key);
  return selected.length === 0 || selected.length === options.length ? null : selected;
}

export function subscriptionLabels(keys: readonly string[] | null, channel: SubscriptionChannel) {
  if (!keys) return [];
  return getSubscriptionOptions(channel).filter((option) => keys.includes(option.key)).map((option) => option.label);
}

/**
 * Describes which incidents a feed subscription receives. Incidents for every service are
 * always included. Whole services match all of their incidents. For services with sub
 * components, an incident matches when it names a selected component, or when it names no
 * component and therefore concerns the whole service. Legacy combined payment rows match
 * the payment methods they used to cover.
 */
export function subscriptionIncidentScopes(keys: readonly string[]) {
  const wholeServiceKeys: string[] = [];
  const componentScopes: { serviceKey: string; componentKeys: string[] }[] = [];
  for (const service of services) {
    const children = getServiceComponents(service.key);
    if (!children.length) {
      if (keys.includes(service.key)) wholeServiceKeys.push(service.key);
      continue;
    }
    const componentKeys: string[] = [service.key, ...children.map((component) => component.key)].filter((key) => keys.includes(key));
    if (!componentKeys.length) continue;
    if (componentKeys.some((key) => (paymentComponentKeys as readonly string[]).includes(key))) componentKeys.push(legacyPaymentComponent.key);
    if (componentKeys.some((key) => key === "sapada-qris-generate" || key === "sapada-qris-check")) componentKeys.push(legacyQrisComponent.key);
    componentScopes.push({ serviceKey: service.key, componentKeys });
  }
  return { wholeServiceKeys, componentScopes };
}

export function subscriptionFeedPath(keys: readonly string[] | null) {
  return keys?.length ? `/rss.xml?${new URLSearchParams(keys.map((key) => ["component", key]))}` : "/rss.xml";
}
