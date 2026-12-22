// Neon Function, not part of the Next.js app. A Neon schedule trigger calls it
// every five minutes and it asks the status app to run its checks, so monitoring
// does not rely only on GitHub Actions and Vercel Cron. See README.md to deploy.

// Neon retries failed deliveries for up to 72 hours. The next occurrence already
// covers an old one, so late deliveries are acknowledged without a check.
const maximumDelayMs = 4 * 60_000;
const requestTimeoutMs = 60_000;

async function handle(request: Request) {
  // Neon strips X-Neon-* headers sent by clients, so only its triggers have this.
  if (request.method !== "POST" || !request.headers.get("x-neon-trigger-invocation-id")) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { STATUS_URL: statusUrl, MONITOR_TOKEN: token } = process.env;
  if (!statusUrl || !token) {
    console.error("STATUS_URL and MONITOR_TOKEN must be set");
    return Response.json({ error: "Not configured" }, { status: 500 });
  }

  const event = await request.json().catch(() => null) as { data?: { scheduled_at?: string } } | null;
  const scheduledAt = event?.data?.scheduled_at ?? "unknown";
  if (Date.now() - Date.parse(scheduledAt) > maximumDelayMs) {
    console.warn(`check ${scheduledAt}: skipped, delivered too late`);
    return Response.json({ skipped: true });
  }

  const started = performance.now();
  try {
    const response = await fetch(new URL("/api/check", statusUrl), {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      redirect: "error",
      signal: AbortSignal.timeout(requestTimeoutMs),
    });
    await response.body?.cancel();
    const summary = `check ${scheduledAt}: HTTP ${response.status} in ${Math.round(performance.now() - started)}ms`;
    if (response.ok) {
      console.log(summary);
      return Response.json({ ok: true });
    }
    console.error(summary);
  } catch (cause) {
    console.error(`check ${scheduledAt}: request failed`, cause);
  }
  // A non-2xx response makes Neon retry this occurrence.
  return Response.json({ error: "Status check failed" }, { status: 502 });
}

const statusCheck = { fetch: handle };

export default statusCheck;
