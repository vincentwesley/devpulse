import { add, el, type Project } from "./api";
import { tileBackground, tileColors } from "./hubutil";

const MIN_WEEKS = 16;
/** Weekly churn -> bar heights in percent of the tallest week (square root, so one huge week doesn't flatten the rest); [] with too little to draw. */
export function skyline(freq: Project["codeFreq"] | undefined): number[] {
  const v = (freq ?? []).map((w) => Math.max(0, w.add + w.del));
  const max = Math.max(0, ...v);
  if (!max || v.filter(Boolean).length < 2) return [];
  const bars = v.map((n) => (n ? Math.max(6, Math.round(Math.sqrt(n / max) * 100)) : 0));
  return [...Array<number>(Math.max(0, MIN_WEEKS - bars.length)).fill(0), ...bars]; // a young project's weeks stand at the right end, not as four wide blocks
}

const NS = "http://www.w3.org/2000/svg";
/**
 * The cover of a project that has no picture (or whose picture doesn't load): its name on its languages' colours, over a skyline
 * of its last weeks of work. Decorative: the name always stands beside it as text.
 */
export function coverArt(p: Project, cls: string): HTMLElement {
  const t = el("div", "", `${cls} art`, { "aria-hidden": "true" });
  t.style.background = tileBackground(tileColors(p.languages));
  const bars = skyline(p.codeFreq);
  if (bars.length) {
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", "art__bars");
    svg.setAttribute("viewBox", `0 0 ${bars.length * 10} 100`);
    svg.setAttribute("preserveAspectRatio", "none");
    bars.forEach((h, i) => {
      const r = document.createElementNS(NS, "rect");
      for (const [k, v] of Object.entries({ x: i * 10 + 1, y: 100 - h, width: 8, height: h })) r.setAttribute(k, String(v));
      add(svg, r);
    });
    add(t, svg);
  }
  add(t, el("span", p.name, "art__name"));
  return t;
}
