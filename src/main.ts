// Day-one probe: robotty fetch, non-ASCII text, xpm bitmap, priority 90.
import { device } from "@shared/device";
import manifest from "./appmeta/manifest.json";

const APP = manifest.id;
const report = (tag: string) => (e: unknown) =>
  console.error(`probe ${tag}: ${String((e as { message?: string })?.message ?? e)}`);

const XPM = [
  "! XPM2",
  "8 8 3 1",
  ". c none",
  "a c #9146FF",
  "b c #FFFFFF",
  "...aa...",
  "..abba..",
  ".abbbba.",
  "abbbbbba",
  "aabbbbaa",
  ".aabbaa.",
  "..aaaa..",
  "...aa...",
].join("\n");

async function probeFetch(channel: string): Promise<void> {
  const t0 = Date.now();
  const res = await fetch(
    `https://recent-messages.robotty.de/api/v2/recent-messages/${channel}?limit=3&hide_moderated_messages=true`,
  );
  const text = await res.text();
  console.log(`probe fetch ${channel}: status=${res.status} len=${text.length} ms=${Date.now() - t0}`);
  console.log(`probe body: ${text.slice(0, 300)}`);
}

async function draw(priority: number): Promise<void> {
  await device.DisplayDraw({
    application_name: APP,
    priority,
    elements: [
      { id: "gem", type: "xpmbitmap", data: XPM, x: 0, y: 0, align: "top_left", z_index: 1 } as never,
      { id: "a", type: "text", text: "Zoë 名 ok", font: "small", color: "#FFFFFFFF", x: 10, y: 0, align: "top_left", z_index: 1 },
      { id: "b", type: "text", text: "Zoë 名 ok", font: "global", color: "#FFFF00FF", x: 10, y: 8, align: "top_left", z_index: 1 },
      { id: "c", type: "text", text: `P${priority} Zoë 名`, font: "small", color: "#FFFFFFFF", x: 0, y: 0, align: "top_left", z_index: 1, display: "back" } as never,
      { id: "d", type: "text", text: "Zoë 名 global", font: "global", color: "#FFFFFFFF", x: 0, y: 12, align: "top_left", z_index: 1, display: "back" } as never,
    ],
  });
  console.log(`probe draw p${priority} ok`);
}

function main(): void {
  void probeFetch("xqc").catch(report("fetch"));
  void draw(50).catch(report("draw50"));
  let n = 0;
  const timer = setInterval(() => {
    n += 1;
    const p = n % 2 === 0 ? 50 : 90;
    void draw(p).catch(report(`draw${p}`));
    if (n === 2) void probeFetch("xqc").catch(report("fetch2"));
  }, 4000);
  const unbind = listen("input", (event) => {
    if (event.key !== "back" || event.action !== "short") return;
    clearInterval(timer);
    setTimeout(unbind, 0);
  });
}

main();
