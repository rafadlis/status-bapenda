// Helpers for Playwright screen recordings that people watch: browser context
// options for a large, sharp recording, a visible mouse cursor and a keystroke
// display. Headless Chrome draws no pointer, so this adds one to every page of a
// browser context. It grows while it moves, so viewers can follow it, settles back at rest
// and ripples on clicks. Keys show at the bottom of the page: typed text as it
// builds up (password and one-time-code fields as dots) and shortcuts or special
// keys as keycaps. `glide` and `click` move the mouse in small eased steps instead
// of jumping, and `scrollTo`, `moveTo`, `click` and `scroll` glide the page instead
// of cutting to the new position. See the "Videos" section of docs/video-tutorial.md.
//
//   import { recordingOptions, installCursor, click, scroll } from "<worktree>/scripts/video/record.mjs";
//   const context = await browser.newContext(recordingOptions(outDir));
//   await installCursor(context);
//   await click(page, page.getByRole("button", { name: "Masuk" }));
//   await page.keyboard.type("Garut", { delay: 60 }); // shown as typed text
//   await page.keyboard.press("Control+K");           // shown as keycaps
//   await scroll(page, 600);                          // eased scroll down

/**
 * Browser context options for a recording that `pnpm video:frame` shows large.
 * The page is laid out at 1200x640 CSS pixels, so it keeps the desktop layout,
 * and the frame enlarges it 1.5x to fill a 1920x1080 video. (Chrome's screencast
 * always captures CSS pixels, so a higher device scale factor gains nothing.)
 */
export function recordingOptions(dir, overrides = {}) {
  return {
    viewport: { width: 1200, height: 640 },
    recordVideo: { dir, size: { width: 1200, height: 640 } },
    locale: "id-ID",
    timezoneId: "Asia/Jakarta",
    serviceWorkers: "block",
    ...overrides,
  };
}

const positions = new WeakMap();
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/**
 * Adds the cursor and the keystroke display to every page the context opens.
 * Call before `newPage()`. `{ keys: false }` leaves the keystroke display out.
 * It also keeps full-page screenshots out of the recording (see keepFrameSize).
 */
export async function installCursor(context, { keys = true } = {}) {
  await context.addInitScript(cursorScript, { keys });
  keepFrameSize(context);
}

/**
 * A full-page screenshot makes Chrome draw the whole page height for a moment,
 * and the recording shrinks those frames to fit, so the video shows the page as a
 * narrow strip at the top left with gray beside it. While recording,
 * `page.screenshot({ fullPage: true })` therefore captures only the viewport.
 * A `locator.screenshot()` of an element taller than the viewport does the same;
 * avoid it while recording.
 */
export function keepFrameSize(context) {
  let warned = false;
  const guard = (page) => {
    if (page.screenshot.keepsFrameSize) return;
    const screenshot = page.screenshot.bind(page);
    const guarded = (options = {}) => {
      if (!options.fullPage) return screenshot(options);
      if (!warned) {
        warned = true;
        console.warn("record.mjs: full-page screenshots distort the recording, so this one captures only the viewport");
      }
      return screenshot({ ...options, fullPage: false });
    };
    guarded.keepsFrameSize = true;
    page.screenshot = guarded;
  };
  context.pages().forEach(guard);
  context.on("page", guard);
  if (context.newPage.keepsFrameSize) return;
  const newPage = context.newPage.bind(context);
  const guardedNewPage = async (...args) => {
    const page = await newPage(...args);
    guard(page);
    return page;
  };
  guardedNewPage.keepsFrameSize = true;
  context.newPage = guardedNewPage;
}

/** Moves the mouse to (x, y) along a slight curve, easing in and out. */
export async function glide(page, x, y, { duration } = {}) {
  const viewport = page.viewportSize() ?? { width: 1280, height: 800 };
  const from = positions.get(page) ?? { x: viewport.width / 2, y: viewport.height / 2 };
  const distance = Math.hypot(x - from.x, y - from.y);
  if (distance < 1) return;
  const ms = duration ?? Math.min(1_200, 380 + distance * 0.7);
  const steps = Math.max(2, Math.round(ms / 16));
  // Bend the path a little to one side, as a hand does.
  const bend = Math.min(80, distance * 0.12);
  const normal = { x: -(y - from.y) / distance, y: (x - from.x) / distance };
  for (let step = 1; step <= steps; step += 1) {
    const t = easeInOut(step / steps);
    const arc = Math.sin(Math.PI * t) * bend;
    await page.mouse.move(from.x + (x - from.x) * t + normal.x * arc, from.y + (y - from.y) * t + normal.y * arc);
    await sleep(ms / steps);
  }
  positions.set(page, { x, y });
}

/**
 * Scrolls the element to the middle of the view if it is not fully visible,
 * easing in and out instead of jumping. Every scrolling container on the way
 * moves together, as with `scrollIntoView`.
 */
export async function scrollTo(locator, { duration } = {}) {
  await locator.waitFor({ state: "visible" });
  await locator.evaluate(smoothScrollIntoView, { duration: duration ?? null });
}

/**
 * Scrolls by `deltaY` pixels (negative scrolls up) at the mouse pointer, as a
 * mouse wheel does, in small eased steps. Move the pointer over the part to
 * scroll first if it is not the page itself.
 */
export async function scroll(page, deltaY, { deltaX = 0, duration } = {}) {
  const distance = Math.hypot(deltaX, deltaY);
  if (distance < 1) return;
  const ms = duration ?? Math.min(1_400, 450 + distance * 0.6);
  const steps = Math.max(2, Math.round(ms / 16));
  let doneX = 0;
  let doneY = 0;
  for (let step = 1; step <= steps; step += 1) {
    const t = easeInOut(step / steps);
    const x = Math.round(deltaX * t) - doneX;
    const y = Math.round(deltaY * t) - doneY;
    if (x || y) await page.mouse.wheel(x, y);
    doneX += x;
    doneY += y;
    await sleep(ms / steps);
  }
  // Let the last wheel event land before the next action.
  await sleep(120);
}

/** Glides to the middle of the element, scrolling it smoothly into view first. */
export async function moveTo(page, locator, options) {
  await scrollTo(locator);
  const box = await locator.boundingBox();
  if (!box) throw new Error("moveTo: the element has no box (hidden or detached)");
  await glide(page, box.x + box.width / 2, box.y + box.height / 2, options);
}

/** Glides to the element, pauses so the viewer sees the target, then clicks it. */
export async function click(page, locator, options) {
  await moveTo(page, locator, options);
  await sleep(150);
  await locator.click();
  await sleep(300);
}

// Runs inside the page, so it must not use anything from this module. The
// browser works out where every scrolling container must end up; those positions
// are then reached frame by frame.
function smoothScrollIntoView(element, { duration }) {
  const ancestors = [];
  for (let node = element.parentElement; node; node = node.parentElement) ancestors.push(node);
  const scrollers = document.scrollingElement && !ancestors.includes(document.scrollingElement)
    ? [...ancestors, document.scrollingElement]
    : ancestors;

  // Already fully visible inside the viewport and every clipping container?
  const MARGIN = 16;
  const rect = element.getBoundingClientRect();
  let top = MARGIN;
  let bottom = innerHeight - MARGIN;
  let left = 0;
  let right = innerWidth;
  for (const node of ancestors) {
    if (node === document.documentElement || node === document.body) continue;
    const style = getComputedStyle(node);
    const box = node.getBoundingClientRect();
    if (style.overflowY !== "visible") {
      top = Math.max(top, box.top);
      bottom = Math.min(bottom, box.bottom);
    }
    if (style.overflowX !== "visible") {
      left = Math.max(left, box.left);
      right = Math.min(right, box.right);
    }
  }
  if (rect.top >= top && rect.bottom <= bottom && rect.left >= left && rect.right <= right) return 0;

  const from = scrollers.map((node) => [node.scrollLeft, node.scrollTop]);
  element.scrollIntoView({ block: rect.height > (bottom - top) * 0.8 ? "start" : "center", inline: "nearest", behavior: "instant" });
  const to = scrollers.map((node) => [node.scrollLeft, node.scrollTop]);
  const moving = scrollers
    .map((node, index) => ({ node, from: from[index], to: to[index] }))
    .filter(({ from, to }) => from[0] !== to[0] || from[1] !== to[1]);
  for (const { node, from } of moving) node.scrollTo({ left: from[0], top: from[1], behavior: "instant" });
  const distance = Math.max(0, ...moving.map(({ from, to }) => Math.hypot(to[0] - from[0], to[1] - from[1])));
  if (distance < 2) {
    for (const { node, to } of moving) node.scrollTo({ left: to[0], top: to[1], behavior: "instant" });
    return distance;
  }

  const ms = duration ?? Math.min(1_400, 450 + distance * 0.6);
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
  return new Promise((resolve) => {
    const start = performance.now();
    const frame = (now) => {
      const t = Math.min(1, (now - start) / ms);
      const k = ease(t);
      for (const { node, from, to } of moving) {
        node.scrollTo({ left: from[0] + (to[0] - from[0]) * k, top: from[1] + (to[1] - from[1]) * k, behavior: "instant" });
      }
      if (t < 1) requestAnimationFrame(frame);
      else resolve(distance);
    };
    requestAnimationFrame(frame);
  });
}

// Runs inside each page, so it must not use anything from this module.
function cursorScript({ keys }) {
  if (window.top !== window) return;
  const KEY = "__videoCursor";
  let x = innerWidth / 2;
  let y = innerHeight / 2;
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY) ?? "null");
    if (saved) ({ x, y } = saved);
  } catch {}
  let lastX = x;
  let lastY = y;
  let scale = 1;
  let pressed = false;
  let host;
  let pointer;
  let keyPanel;

  addEventListener("mousemove", (event) => ({ clientX: x, clientY: y } = event), { capture: true, passive: true });
  addEventListener("mouseup", () => (pressed = false), { capture: true, passive: true });
  addEventListener(
    "mousedown",
    (event) => {
      pressed = true;
      ({ clientX: x, clientY: y } = event);
      raise();
      if (!host) return;
      const ripple = document.createElement("div");
      ripple.style.cssText = `position:fixed;left:${x - 22}px;top:${y - 22}px;width:44px;height:44px;border-radius:50%;border:3px solid rgb(59 130 246);background:rgb(59 130 246 / 0.25);pointer-events:none`;
      host.append(ripple);
      ripple
        .animate([{ transform: "scale(0.3)", opacity: 1 }, { transform: "scale(1.6)", opacity: 0 }], {
          duration: 550,
          easing: "cubic-bezier(.2,.7,.3,1)",
        })
        .finished.then(() => ripple.remove());
    },
    { capture: true, passive: true },
  );
  addEventListener("pagehide", () => {
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ x, y }));
    } catch {}
  });

  // A manual popover sits in the top layer, above the page's own dialogs.
  function raise() {
    if (!host?.isConnected) return;
    try {
      if (host.matches(":popover-open")) host.hidePopover();
      host.showPopover();
    } catch {}
  }

  function mount() {
    if (host?.isConnected || !document.body) return;
    host = document.createElement("div");
    host.setAttribute("popover", "manual");
    host.setAttribute("aria-hidden", "true");
    host.style.cssText =
      "position:fixed;inset:auto;left:0;top:0;width:0;height:0;margin:0;padding:0;border:0;background:none;overflow:visible;pointer-events:none";
    pointer = document.createElement("div");
    pointer.style.cssText =
      "position:fixed;left:0;top:0;width:28px;height:28px;transform-origin:4px 3px;pointer-events:none;filter:drop-shadow(0 2px 3px rgb(0 0 0 / .35))";
    pointer.innerHTML =
      '<svg width="28" height="28" viewBox="0 0 28 28"><path d="M4 3 L4 23 L9.5 17.8 L13.2 26 L17 24.3 L13.4 16.3 L21 16.1 Z" fill="#111" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>';
    host.append(pointer);
    if (keys) {
      keyPanel = document.createElement("div");
      keyPanel.setAttribute("data-video-keys", "");
      keyPanel.style.cssText =
        "position:fixed;left:50%;bottom:28px;transform:translateX(-50%);display:flex;align-items:center;gap:8px;max-width:80vw;padding:10px 16px;border-radius:14px;background:rgb(17 24 39 / .82);color:#fff;font:500 20px/1.2 system-ui,sans-serif;box-shadow:0 8px 30px rgb(0 0 0 / .3);opacity:0;transition:opacity .25s;pointer-events:none;white-space:pre";
      host.append(keyPanel);
    }
    document.body.append(host);
    raise();
  }

  // Keystroke display: typed text builds up; shortcuts and special keys show as
  // keycaps. Text typed into password or one-time-code fields shows as dots.
  const KEY_NAMES = {
    Enter: "Enter ↵", Tab: "Tab ⇥", Escape: "Esc", Backspace: "⌫", Delete: "Del", " ": "Space",
    ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", PageUp: "PgUp", PageDown: "PgDn",
  };
  const MODIFIERS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock"]);
  let typed = "";
  let typedTarget = null;
  let lastCombo = "";
  let comboCount = 0;
  let hideTimer;

  const keycap = (label) =>
    `<span style="display:inline-block;min-width:1.6em;padding:3px 9px;border-radius:7px;background:rgb(255 255 255 / .14);border:1px solid rgb(255 255 255 / .28);border-bottom-width:3px;text-align:center">${label}</span>`;
  const escapeHtml = (text) => text.replace(/[&<>]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[char]);

  function show(html) {
    if (!keyPanel) return;
    keyPanel.innerHTML = html;
    keyPanel.style.opacity = "1";
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => {
      keyPanel.style.opacity = "0";
      typed = "";
      typedTarget = null;
      lastCombo = "";
    }, 1_800);
  }

  if (keys) {
    addEventListener(
      "keydown",
      (event) => {
        if (MODIFIERS.has(event.key)) return;
        const target = event.target;
        // Passwords, one-time codes and card numbers; mark anything else with data-video-secret.
        const secret =
          target?.type === "password" ||
          /one-time-code|cc-/.test(target?.autocomplete ?? "") ||
          Boolean(target?.closest?.('[data-slot="input-otp"], [data-video-secret]'));
        const combo = event.ctrlKey || event.metaKey || event.altKey;
        if (!combo && event.key.length === 1) {
          if (typedTarget !== target) typed = "";
          typedTarget = target;
          lastCombo = "";
          typed += secret ? "•" : event.key;
          const tail = typed.length > 36 ? `…${typed.slice(-35)}` : typed;
          show(`<span style="opacity:.6;font-size:16px">⌨</span><span>${escapeHtml(tail)}</span><span style="width:2px;height:1.1em;background:#fff;opacity:.7"></span>`);
          return;
        }
        if (!combo && event.key === "Backspace" && typed && typedTarget === target) {
          typed = typed.slice(0, -1);
          show(`<span style="opacity:.6;font-size:16px">⌨</span><span>${escapeHtml(typed)}</span>${keycap("⌫")}`);
          return;
        }
        const parts = [];
        if (event.ctrlKey) parts.push("Ctrl");
        if (event.altKey) parts.push("Alt");
        if (event.shiftKey) parts.push("Shift");
        if (event.metaKey) parts.push("⌘");
        parts.push(KEY_NAMES[event.key] ?? (event.key.length === 1 ? event.key.toUpperCase() : event.key));
        const label = parts.join("+");
        comboCount = label === lastCombo ? comboCount + 1 : 1;
        lastCombo = label;
        typed = "";
        typedTarget = null;
        const caps = parts.map(keycap).join('<span style="opacity:.6">+</span>');
        show(comboCount > 1 ? `${caps}<span style="opacity:.7;font-size:16px">×${comboCount}</span>` : caps);
      },
      { capture: true, passive: true },
    );
  }

  function frame() {
    if (!host?.isConnected) mount();
    if (pointer) {
      const speed = Math.hypot(x - lastX, y - lastY);
      lastX = x;
      lastY = y;
      // Up to 2x while moving fast; grow quickly, shrink slowly.
      const target = 1 + Math.min(speed / 14, 1);
      scale += (target - scale) * (target > scale ? 0.35 : 0.08);
      pointer.style.transform = `translate(${x - 4}px, ${y - 3}px) scale(${scale * (pressed ? 0.85 : 1)})`;
    }
    requestAnimationFrame(frame);
  }

  // Dialogs that use the top layer would cover the cursor; lift it above them.
  setInterval(() => {
    const others = [...document.querySelectorAll(":modal, :popover-open")].some((element) => element !== host);
    if (others) raise();
  }, 400);
  requestAnimationFrame(frame);
}
