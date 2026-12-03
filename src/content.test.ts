import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** The text of a source file, read from the project root. */
function read(path: string): string {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}

const FILES = ["src/strings.ts", "index.html"] as const;

describe("page content", () => {
  it.each(FILES)("%s has no web link", (path) => {
    expect(read(path)).not.toMatch(/https?:|\/\/[a-z0-9-]+\.[a-z]{2,}/i);
  });

  it.each(FILES)("%s has no e-mail address", (path) => {
    expect(read(path)).not.toContain("@");
  });

  it.each(FILES)("%s has no digit run like a phone number", (path) => {
    // 7 or more digits, also when a space, a dot, a dash or a bracket splits them.
    const squeezed = read(path).replace(/(?<=\d)[\s().+-]+(?=\d)/g, "");
    expect(squeezed).not.toMatch(/\d{7,}/);
  });

  it("index.html has a neutral description and a favicon", () => {
    const html = read("index.html");
    expect(html).toMatch(/<meta\s+name="description"\s+content="[^"]{20,}"/);
    expect(html).toMatch(/<link\s+rel="icon"/);
  });

  it("the favicon is an SVG file", () => {
    expect(read("public/favicon.svg")).toContain("<svg");
  });
});
