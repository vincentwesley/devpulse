import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The docs point at code as `src/file.ts:LINE` [name]. A later edit moves lines, so each pointer must still land on a line
// that holds the name it promises; when this fails, move the number to the name's new line.
const docs = ["README.md", ...readdirSync("docs").filter((f) => f.endsWith(".md")).map((f) => `docs/${f}`)];
const REF = /`(src\/[^`]*?):(\d+)` \[([A-Za-z_]+)\]/g;

describe("line pointers in the docs still land on their names", () => {
  for (const doc of docs) {
    const refs = [...readFileSync(doc, "utf8").matchAll(REF)];
    if (!refs.length) continue;
    it(doc, () => {
      const wrong = refs.flatMap(([ref, file, line, name]) => {
        const text = readFileSync(file, "utf8").split("\n")[Number(line) - 1] ?? "";
        return text.includes(name) ? [] : [ref];
      });
      expect(wrong).toEqual([]);
    });
  }
});
