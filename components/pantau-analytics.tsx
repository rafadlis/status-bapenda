import Script from "next/script";

// Usage analytics go to Pantau, Bapenda's self-hosted PostHog-compatible service.
// The loader below is the official posthog-js <script> snippet; Pantau serves the
// SDK itself from /static/array.js. The project key is a public client token.
// Analytics run only on the production hostname, never in development or previews.
// Inputs and autocaptured text are masked; send no NIK, NPWP or phone numbers.
const PANTAU_HOST = "https://pantau.bapenda.garutkab.go.id";
const PANTAU_KEY = "phc_ujR2opbW7yU8a83hUJO7Azh0XhdGNrqQ";
const PRODUCTION_HOSTNAMES = ["status.bapenda.garutkab.go.id"];
// Routes whose next path segment is a secret (for example a token link).
const SECRET_PATH_PREFIXES: string[] = [];

const options = {
  api_host: PANTAU_HOST,
  ui_host: PANTAU_HOST,
  defaults: "2026-05-30",
  person_profiles: "identified_only",
  capture_pageview: "history_change",
  capture_exceptions: true,
  mask_all_text: true,
  session_recording: { maskAllInputs: true },
};

// Masks the values of sensitive query parameters such as ?token= and secret path
// segments in every URL-like property before an event leaves the browser.
const scrubUrls = `function (event) {
  var sensitive = /token|secret|pass|code|state|sig|key|nik|npwp|phone|telepon|email/i;
  var prefixes = ${JSON.stringify(SECRET_PATH_PREFIXES)};
  var secretPath = prefixes.length ? new RegExp("^(/(?:" + prefixes.join("|") + ")/)[^/?#]+") : null;
  function cleanPath(path) {
    return secretPath ? path.replace(secretPath, "$1*") : path;
  }
  function clean(value) {
    if (typeof value !== "string") return value;
    if (value.charAt(0) === "/") return cleanPath(value);
    if (!/^https?:/.test(value)) return value;
    try {
      var url = new URL(value);
      var names = [];
      url.searchParams.forEach(function (_, name) { if (sensitive.test(name)) names.push(name); });
      names.forEach(function (name) { url.searchParams.set(name, "*"); });
      url.pathname = cleanPath(url.pathname);
      var next = url.toString();
      return names.length || next !== value ? next : value;
    } catch (error) {
      return value;
    }
  }
  if (!event) return event;
  var props = event.properties || {};
  [props, props.$set, props.$set_once, event.$set, event.$set_once].forEach(function (bag) {
    if (!bag) return;
    for (var name in bag) if (/url|referrer|pathname/i.test(name)) bag[name] = clean(bag[name]);
  });
  // Session recording meta events carry the page address too.
  if (Array.isArray(props.$snapshot_data)) props.$snapshot_data.forEach(function (snapshot) {
    if (snapshot && snapshot.type === 4 && snapshot.data) snapshot.data.href = clean(snapshot.data.href);
  });
  return event;
}`;

const loader = `(function () {
if (${JSON.stringify(PRODUCTION_HOSTNAMES)}.indexOf(location.hostname) === -1) return;
!function(t,e){var o,n,p,r;e.__SV||(window.posthog&&window.posthog.__loaded)||(window.posthog=e,e._i=[],e.init=function(i,s,a){function g(t,e){var o=e.split(".");2==o.length&&(t=t[o[0]],e=o[1]),t[e]=function(){t.push([e].concat(Array.prototype.slice.call(arguments,0)))}}(p=t.createElement("script")).type="text/javascript",p.crossOrigin="anonymous",p.async=!0,p.src=s.api_host+"/static/array.js",(r=t.getElementsByTagName("script")[0]).parentNode.insertBefore(p,r);var u=e;for(void 0!==a?u=e[a]=[]:a="posthog",u.people=u.people||[],u.toString=function(t){var e="posthog";return"posthog"!==a&&(e+="."+a),t||(e+=" (stub)"),e},u.people.toString=function(){return u.toString(1)+".people (stub)"},o="capture identify alias people.set people.set_once set_config register register_once unregister opt_out_capturing has_opted_out_capturing opt_in_capturing reset isFeatureEnabled onFeatureFlags getFeatureFlag getFeatureFlagPayload reloadFeatureFlags group captureException".split(" "),n=0;n<o.length;n++)g(u,o[n]);e._i.push([i,s,a])},e.__SV=1)}(document,window.posthog||[]);
var options = ${JSON.stringify(options)};
options.before_send = ${scrubUrls};
posthog.init(${JSON.stringify(PANTAU_KEY)}, options);
})();`;

export function PantauAnalytics() {
  return (
    <Script id="pantau-analytics" strategy="afterInteractive">
      {loader}
    </Script>
  );
}
