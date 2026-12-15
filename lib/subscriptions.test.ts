import assert from "node:assert/strict";
import test from "node:test";
import { getSubscriptionGroups, getSubscriptionOptions, parseSubscriptionKeys, subscriptionFeedPath, subscriptionIncidentScopes, subscriptionLabels } from "./subscriptions";

test("subscription groups list sub components under their service and whole services together", () => {
  const groups = getSubscriptionGroups("feed");
  assert.deepEqual(groups.map((group) => group.key), ["sapada", "simpul-pad", "standalone"]);
  assert.deepEqual(groups[0].options.slice(0, 2).map((option) => option.name), ["Situs SAPADA", "TTE"]);
  assert.deepEqual(groups[2].options.map((option) => option.key), ["struk-berhadiah", "sop-studio", "lms-bapenda", "bapenda"]);
});

test("WhatsApp subscriptions omit components whose checks are skipped", () => {
  assert.ok(getSubscriptionOptions("feed").some((option) => option.key === "sapada-qris-check"));
  assert.ok(!getSubscriptionOptions("alerts").some((option) => option.key === "sapada-qris-check"));
  assert.equal(parseSubscriptionKeys(["sapada-qris-check"], "alerts"), undefined);
});

test("subscription keys are validated, deduplicated and kept in display order", () => {
  assert.deepEqual(parseSubscriptionKeys(["simpul-pad-login", "sapada-tte", "sapada-tte"], "feed"), ["sapada-tte", "simpul-pad-login"]);
  assert.deepEqual(parseSubscriptionKeys(["sapada-tte,sop-studio"], "feed"), ["sapada-tte", "sop-studio"]);
  assert.equal(parseSubscriptionKeys(["sapada-tte", "unknown"], "feed"), undefined);
});

test("an empty or complete selection means every component", () => {
  assert.equal(parseSubscriptionKeys([], "alerts"), null);
  assert.equal(parseSubscriptionKeys([""], "feed"), null);
  assert.equal(parseSubscriptionKeys(getSubscriptionOptions("alerts").map((option) => option.key), "alerts"), null);
});

test("labels name the service of shared component names", () => {
  assert.deepEqual(subscriptionLabels(["sapada-va-bjb", "simpul-pad-va", "bapenda"], "feed"), [
    "SAPADA · Virtual Account BJB", "Simpul PAD · Virtual Account BJB", "Bapenda Garut",
  ]);
  assert.deepEqual(subscriptionLabels(null, "feed"), []);
});

test("feed scopes keep services isolated and cover legacy payment rows", () => {
  assert.deepEqual(subscriptionIncidentScopes(["sapada-va-bjb", "simpul-pad", "sop-studio"]), {
    wholeServiceKeys: ["sop-studio"],
    componentScopes: [
      { serviceKey: "sapada", componentKeys: ["sapada-va-bjb", "sapada-payment"] },
      { serviceKey: "simpul-pad", componentKeys: ["simpul-pad"] },
    ],
  });
  assert.deepEqual(subscriptionIncidentScopes(["sapada-qris-generate"]).componentScopes[0].componentKeys,
    ["sapada-qris-generate", "sapada-payment", "sapada-qris"]);
});

test("feed paths repeat the component parameter", () => {
  assert.equal(subscriptionFeedPath(null), "/rss.xml");
  assert.equal(subscriptionFeedPath(["sapada-tte", "simpul-pad-login"]), "/rss.xml?component=sapada-tte&component=simpul-pad-login");
});
