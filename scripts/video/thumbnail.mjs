// The app's own thumbnail design, 1280x720: an airport departure board. Black
// split-flap tiles spell the title, two smaller rows list services with a green or
// amber lamp, and the recording shows on a monitor hanging beside the board.
// youtube-kit.mjs shrinks the <h1> until each of its rows fits in data-fit pixels,
// so the title tiles are sized in em. Fonts: Liberation Sans Narrow (srv10).
import brand from "./brand.mjs";

const PANEL = { width: 356, height: 400 };
// The board's own rows, always the same: a service, its state and the lamp colour.
const ROWS = [
  ["SAPADA", "NORMAL", "green"],
  ["SIMPUL PAD", "DICEK", "amber"],
];

/** `thumbnail.focus` is the point of the 1920x1080 frame in the middle of the monitor. */
function monitorFrame({ focus = [894, 560], scale }) {
  const s = scale * 0.42;
  const width = 1920 * s;
  const height = 1080 * s;
  const clamp = (value, min) => Math.min(0, Math.max(min, value));
  return { left: clamp(PANEL.width / 2 - focus[0] * s, PANEL.width - width), top: clamp(PANEL.height / 2 - focus[1] * s, PANEL.height - height), width, height };
}

export function thumbnailHtml({ video, series, index, frameUrl, logoUrl, escapeHtml }) {
  const tiles = (text, columns) =>
    [...text.toUpperCase().padEnd(columns)].map((letter) => `<b><em${/[MW]/.test(letter) ? ' class="wide"' : ""}>${letter === " " ? "&nbsp;" : escapeHtml(letter)}</em></b>`).join("");
  const { lines, sub } = video.thumbnail;
  const columns = Math.max(...lines.map((line) => line.length));
  const frame = monitorFrame(video.thumbnail);
  const part = series.videos.length > 1 ? ` · ${series.badge} ${index + 1}/${series.videos.length}` : "";
  return `<!doctype html><html><head><meta charset="utf-8"><style>
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:1280px;height:720px;overflow:hidden}
body{position:relative;font-family:"Liberation Sans Narrow","Nimbus Sans Narrow",Arial,sans-serif;font-weight:700;color:#f4f2ec;
  background:repeating-linear-gradient(90deg,#0000 0 3px,#ffffff05 3px 4px),linear-gradient(#34373b,#1d1f22 55%,#141517)}
.board{position:absolute;left:28px;top:28px;width:836px;height:664px;padding:0 24px;border-radius:10px;background:#0b0c0d;
  box-shadow:inset 0 0 0 3px #000,inset 0 8px 30px #000,0 0 0 5px #45494e,0 18px 40px #0009}
.head{height:98px;display:flex;align-items:center;gap:18px;font-size:33px;letter-spacing:.06em}
.head img{height:62px}.head small{margin-left:auto;font-size:27px;font-weight:400;letter-spacing:.02em;color:#c9c6bd}
h1{font-size:150px;line-height:1}
h1 span{display:flex;width:max-content;gap:.045em;margin-bottom:.075em}
b{position:relative;display:block;flex:none;font-weight:700;color:#fdfbf4;overflow:hidden;
  background:linear-gradient(#2e3033,#212326 49%,#131415 51%,#1c1d1f)}
/* Letters are centred on the hinge; M and W are squeezed to the width of the flap. */
em{position:absolute;left:50%;top:54%;font-style:normal;font-size:.9em;line-height:1;transform:translate(-50%,-50%)}
em.wide{transform:translate(-50%,-50%) scaleX(.78)}
/* The hinge across every flap. */
b::after{content:"";position:absolute;left:0;right:0;top:calc(50% - .012em);height:.024em;min-height:2px;background:#000}
h1 b{width:.6em;height:1.12em;border-radius:.05em;box-shadow:inset 0 .012em 0 #ffffff26,0 .02em 0 #000}
.sub{margin:10px 0 18px;font-size:50px;line-height:1.15;color:#ffb52e;white-space:nowrap}
.row{display:flex;align-items:center;gap:3px;margin-bottom:9px;font-size:35px}
.row b{width:27px;height:44px;border-radius:3px;color:#dedbd2}
.lamp{width:30px;height:30px;margin-left:auto;margin-right:12px;border-radius:50%}
.green{background:radial-gradient(circle at 40% 35%,#c9ffe9,#27e0a4 45%,#0d8f66);box-shadow:0 0 24px 5px #19b78acc}
.amber{background:radial-gradient(circle at 40% 35%,#fff0c4,#ffae1a 45%,#b96b00);box-shadow:0 0 24px 5px #ff9d00bb}
.rod{position:absolute;top:0;width:10px;height:110px;background:linear-gradient(90deg,#1a1b1d,#7b8086,#1a1b1d)}
.monitor{position:absolute;left:892px;top:104px;width:${PANEL.width + 4}px;height:${PANEL.height + 4}px;overflow:hidden;border-radius:8px;border:2px solid #000;
  background:#fff;box-shadow:0 0 0 12px #0b0c0d,0 0 0 14px #4d5156,0 22px 44px #000b}
.monitor i{position:absolute;left:${frame.left}px;top:${frame.top}px;width:${frame.width}px;height:${frame.height}px;background:url("${frameUrl}") 0 0/100% 100%}
</style></head><body>
<div class="rod" style="left:960px"></div><div class="rod" style="left:1174px"></div>
<div class="monitor"><i></i></div>
<div class="board">
<div class="head"><img src="${logoUrl}" alt=""><span>${escapeHtml(brand.name.toUpperCase())}</span><small>${escapeHtml(video.audience + part)}</small></div>
<h1 data-fit="788">${lines.map((line) => `<span>${tiles(line, columns)}</span>`).join("")}</h1>
<p class="sub">${escapeHtml(sub)}</p>
${ROWS.map(([service, state, lamp]) => `<div class="row">${tiles(service, 12)}<i class="lamp ${lamp}"></i>${tiles(state, 9)}</div>`).join("\n")}
</div></body></html>`;
}
