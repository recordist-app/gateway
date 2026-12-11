import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { TOOL_NAMES } from "../src/tools.js";

/** Claude Desktop shows the manifest's tools before a person installs, so the list must be the whole list. */
describe("Claude Desktop Extension manifest", () => {
  const read = (p: string) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
  const manifest = read("../mcpb/manifest.json");

  it("names every tool the gateway registers, and no other", () => {
    expect(manifest.tools.map((t: { name: string }) => t.name).sort()).toEqual([...TOOL_NAMES].sort());
  });

  it("carries the package's version", () => {
    expect(manifest.version).toBe(read("../package.json").version);
  });
});
