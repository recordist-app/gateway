/** The plugin's skills: the same in both plugin folders, named as their folders, and never promising to file by themselves. */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { TOOL_NAMES } from "../src/tools.js";

const dir = (p: string) => path.join(__dirname, "../plugins", p, "skills");
const read = (p: string, s: string) => readFileSync(path.join(dir(p), s, "SKILL.md"), "utf8");
// The public repository has no recordist-connect.
const PLUGINS = ["recordist", "recordist-connect"].filter((p) => existsSync(dir(p)));
const ROLE = ["customer-words-for-an-escalation", "stand-up-from-calls", "tickets-from-a-call"];

describe("the plugin's skills", () => {
  it("are the same four in every plugin here, each named as its folder", () => {
    for (const p of PLUGINS) {
      expect(readdirSync(dir(p)).sort()).toEqual([...ROLE, "from-the-record"].sort());
      for (const s of ROLE) expect(read(p, s)).toMatch(new RegExp(`^---\\nname: ${s}\\ndescription: .{40,1024}\\n---\\n`));
    }
    for (const s of ROLE) for (const p of PLUGINS) expect(read(p, s)).toBe(read("recordist", s));
  });

  it("name only tools the gateway has, ask for the words, the speaker and the time, and keep to the house words", () => {
    for (const s of ROLE) {
      const text = read("recordist", s);
      for (const [, name] of text.matchAll(/`([a-z]+_[a-z_]+)`/g)) if (!["meeting_id", "open_only"].includes(name!)) expect(TOOL_NAMES, `${s}: ${name}`).toContain(name);
      expect(text).toMatch(/word for word/);
      expect(text).toMatch(/speaker/);
      expect(text).toMatch(/time in the call/);
      expect(text, s).not.toMatch(/[\u2013\u2014!]/);
    }
    expect(read("recordist", "tickets-from-a-call")).toContain('"Nothing has been filed."');
  });

  // Anthropic's directory refused earlier versions for these (COMMITMENTS C53): a command, a package name, an address or
  // a settings file named in the plugin's text. Links stay in plugin.json's own link fields.
  it("hold no web address, email, command, package name or settings file", () => {
    for (const s of ROLE) expect(read("recordist", s), s).not.toMatch(/https?:|www\.|recordist\.app|\S@\S|\bnpx\b|\bnpm\b|claude mcp|@recordist|\.json\b|\.toml\b/i);
  });
});
