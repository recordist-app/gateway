/** `setup`: each assistant's settings file, with and without other servers in it, written and put back. */
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HELP } from "../src/cli.js";
import { addJsonServer, addTomlServer, removeJsonServer, removeTomlServer } from "../src/setup-edit.js";
import { ASSISTANTS, parseSetupArgs, setupCommand } from "../src/setup.js";

let home: string;
beforeEach(() => { home = mkdtempSync(path.join(tmpdir(), "gateway-setup-")); });
afterEach(() => { rmSync(home, { recursive: true, force: true }); vi.unstubAllGlobals(); });

type Opts = { platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; version?: string; confirm?: (() => Promise<boolean>) | null };
async function run(argv: string[], o: Opts = {}) {
  let out = "";
  let err = "";
  const code = await setupCommand(argv, {
    stdout: (s) => { out += s; }, stderr: (s) => { err += s; },
    env: { RECORDIST_DATA_DIR: path.join(home, "data"), ...o.env }, platform: o.platform ?? "darwin", home, version: o.version ?? "9.9.9", confirm: o.confirm ?? null,
  });
  return { code, out, err };
}
const YES: Opts = { confirm: async () => true };
const NOBODY = "Nothing was written, since nobody is here to say yes. Run it in a terminal, or name the assistants and add --yes.";
const put = (rel: string, text: string): string => {
  const f = path.join(home, rel);
  mkdirSync(path.dirname(f), { recursive: true });
  writeFileSync(f, text);
  return f;
};
/** Every file under home with its bytes. */
const tree = (dir = home): Record<string, string> =>
  Object.fromEntries(readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
    .map((e) => path.join(e.parentPath, e.name)).sort().map((f) => [path.relative(dir, f), readFileSync(f, "utf8")]));

const ARGS = ["-y", "@recordist/gateway@9.9.9"];
const NPX = { command: "npx", args: ARGS };
const WHERE: Record<string, { file: string; entry: object; key?: string }> = {
  "claude-desktop": { file: "Library/Application Support/Claude/claude_desktop_config.json", entry: NPX },
  "claude-code": { file: ".claude.json", entry: { type: "stdio", ...NPX } },
  cursor: { file: ".cursor/mcp.json", entry: { type: "stdio", ...NPX } },
  vscode: { file: "Library/Application Support/Code/User/mcp.json", entry: { type: "stdio", ...NPX }, key: "servers" },
  gemini: { file: ".gemini/settings.json", entry: NPX },
};
const others = (key: string): string => `{
    // my own note
    "theme": "dark",
    "${key}": {
        "files": { "command": "node", "args": ["a.js"], "env": { "KEY": "do-not-print" } }, // keep me
    },
    "big": 12345678901234567890
}
`;
const OTHERS = others("mcpServers");
const TOML = `model = "x"

# a note
[mcp_servers.files]
command = "node"
args = ["a.js"]

[projects."/w"]
trust_level = "trusted"
`;
const TOML_BLOCK = `[mcp_servers.recordist]\ncommand = "npx"\nargs = ["-y", "@recordist/gateway@9.9.9"]\n`;

describe("setup, one assistant at a time", () => {
  it("covers every assistant it lists", () => {
    expect(ASSISTANTS.map((a) => a.id).sort()).toEqual([...Object.keys(WHERE), "codex"].sort());
  });

  for (const [id, { file, entry, key = "mcpServers" }] of Object.entries(WHERE)) {
    const OTHERS = others(key);
    it(`${id}: adds the entry beside other servers, leaves every other character, and undo restores the bytes`, async () => {
      const f = put(file, OTHERS);
      chmodSync(f, 0o600);
      const before = tree();
      const r = await run([id, "--yes"]);
      expect(r.code, r.err).toBe(0);
      expect(r.out).toContain(f);
      expect(r.out).not.toContain("do-not-print");
      const text = readFileSync(f, "utf8");
      // Take the entry's lines out again and the original is what is left.
      const at = text.indexOf(',\n        "recordist"');
      expect(at).toBeGreaterThan(0);
      const plain = JSON.parse(text.replace(/\/\/.*$/gm, "").replace(/,(\s*[}\]])/g, "$1")) as Record<string, Record<string, unknown>>;
      expect(plain[key]!.recordist).toEqual(entry);
      expect(Object.keys(plain[key]!)).toEqual(["files", "recordist"]);
      expect(text).toContain("// keep me");
      expect(text).toContain("12345678901234567890");
      expect(statSync(f).mode & 0o777).toBe(0o600);
      const beside = `${f}.recordist-${id === "claude-code" ? "note" : "backup"}`;
      expect(r.out.indexOf(beside)).toBeGreaterThan(0);
      expect(r.out.indexOf(beside)).toBeLessThan(r.out.indexOf("goes to their provider"));
      expect(readFileSync(beside, "utf8")).toBe(id === "claude-code" ? "had mcpServers\n" : OTHERS);
      expect(statSync(beside).mode & 0o777).toBe(0o600);
      expect(Object.keys(tree())).toHaveLength(2);
      expect((await run(["--undo"])).code).toBe(0);
      expect(tree()).toEqual(before);
    });

    it(`${id}: makes the file when there is none, and undo takes it and its folders away`, async () => {
      const f = path.join(home, file);
      const r = await run([id, "--yes"]);
      expect(r.code, r.err).toBe(0);
      expect(JSON.parse(readFileSync(f, "utf8"))).toEqual({ [key]: { recordist: entry } });
      expect((await run([id, "--undo"])).out).toContain("removed the file, which setup had made");
      expect(readdirSync(home)).toEqual([]);
    });
  }

  it("codex: adds a table at the end of config.toml, and undo restores the bytes", async () => {
    const f = put(".codex/config.toml", TOML);
    const before = tree();
    expect((await run(["codex", "--yes"])).code).toBe(0);
    expect(readFileSync(f, "utf8")).toBe(`${TOML}\n${TOML_BLOCK}`);
    expect((await run(["codex", "--undo"])).code).toBe(0);
    expect(tree()).toEqual(before);
  });

  it("codex: makes config.toml when there is none, and undo takes it away", async () => {
    expect((await run(["codex", "--yes"])).code).toBe(0);
    expect(readFileSync(path.join(home, ".codex/config.toml"), "utf8")).toBe(TOML_BLOCK);
    await run(["--undo"]);
    expect(readdirSync(home)).toEqual([]);
  });

  it("codex: leaves mcp_servers written another way alone, and shows what to add", async () => {
    const text = 'mcp_servers = { files = { command = "node" } }\n';
    const f = put(".codex/config.toml", text);
    const r = await run(["codex", "--yes"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("[mcp_servers.recordist]");
    expect(readFileSync(f, "utf8")).toBe(text);
  });
});

describe("where the files are", () => {
  it("finds only the assistants that are there, and says so when there is none", async () => {
    expect(await run([], YES)).toMatchObject({ code: 1, out: expect.stringContaining("No supported assistant was found") });
    mkdirSync(path.join(home, ".cursor"));
    const r = await run([], YES);
    expect(r.code).toBe(0);
    expect(Object.keys(tree()).sort()).toEqual([".cursor/mcp.json", ".cursor/mcp.json.recordist-created"]);
  });

  it("Linux and Windows use their own folders", async () => {
    mkdirSync(path.join(home, ".config/Claude"), { recursive: true });
    await run([], { ...YES, platform: "linux" });
    expect(existsSync(path.join(home, ".config/Claude/claude_desktop_config.json"))).toBe(true);
    const env = { APPDATA: path.join(home, "Roaming"), LOCALAPPDATA: path.join(home, "Local") };
    mkdirSync(path.join(home, "Roaming/Claude"), { recursive: true });
    await run(["claude-desktop", "--yes"], { platform: "win32", env });
    expect(existsSync(path.join(home, "Roaming/Claude/claude_desktop_config.json"))).toBe(true);
  });

  it("Windows: writes the file an installed package keeps for itself, when that is the one there", async () => {
    const env = { APPDATA: path.join(home, "Roaming"), LOCALAPPDATA: path.join(home, "Local") };
    const f = put("Local/Packages/Claude_abc/LocalCache/Roaming/Claude/claude_desktop_config.json", '{"mcpServers":{}}');
    expect((await run([], { ...YES, platform: "win32", env })).code).toBe(0);
    expect(JSON.parse(readFileSync(f, "utf8"))).toEqual({ mcpServers: { recordist: NPX } });
    expect(existsSync(path.join(home, "Roaming"))).toBe(false);
    await run(["--undo"], { platform: "win32", env });
    expect(readFileSync(f, "utf8")).toBe('{"mcpServers":{}}');
  });

  it("follows CODEX_HOME, GEMINI_CLI_HOME and CLAUDE_CONFIG_DIR", async () => {
    const at = (n: string) => path.join(home, n);
    await run(["claude-code", "codex", "gemini", "--yes"], { env: { CLAUDE_CONFIG_DIR: at("a"), CODEX_HOME: at("b"), GEMINI_CLI_HOME: at("d") } });
    expect(Object.keys(tree()).filter((f) => !f.endsWith("-created"))).toEqual(["a/.claude.json", "b/config.toml", "d/.gemini/settings.json"]);
  });

  it("writes through a link and leaves the link", async () => {
    const real = put("dotfiles/mcp.json", "{}\n");
    mkdirSync(path.join(home, ".cursor"));
    const link = path.join(home, ".cursor/mcp.json");
    symlinkSync(real, link);
    await run(["cursor", "--yes"]);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readFileSync(real, "utf8")).toContain("@recordist/gateway@9.9.9");
    await run(["--undo"]);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(readFileSync(real, "utf8")).toBe("{}\n");
  });
});

describe("what it will not do", () => {
  it("--dry-run writes nothing, for setup and for undo", async () => {
    put(".cursor/mcp.json", OTHERS);
    put(".codex/config.toml", TOML);
    const before = tree();
    const r = await run(["--dry-run"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('"@recordist/gateway@9.9.9"');
    expect(r.out).toContain("Nothing was written.");
    expect(tree()).toEqual(before);
    await run([], YES);
    const written = tree();
    expect((await run(["--undo", "--dry-run"])).out).toContain("Nothing was changed.");
    expect(tree()).toEqual(written);
  });

  it("asks first: a no, or nobody there to answer, writes nothing", async () => {
    put(".cursor/mcp.json", "{}");
    const before = tree();
    expect((await run([], { confirm: async () => false })).out).toContain("Nothing was written.");
    expect((await run([])).out).toContain(NOBODY);
    expect(tree()).toEqual(before);
    expect((await run([], { confirm: async () => true })).code).toBe(0);
    expect(tree()).not.toEqual(before);
  });

  it("leaves an entry of the person's own alone, whatever its name", async () => {
    put(".cursor/mcp.json", '{"mcpServers":{"calls":{"command":"npx","args":["-y","@recordist/gateway"]}}}');
    put(".gemini/settings.json", '{"mcpServers":{"recordist":{"command":"my-own"}}}');
    const before = tree();
    const r = await run([], YES);
    expect(r.code).toBe(0);
    expect(r.out).toContain("Already connected, as calls.");
    expect(tree()).toEqual(before);
    expect((await run(["--undo"])).out).toContain("Setup has changed nothing here");
    expect(tree()).toEqual(before);
  });

  it("leaves a file it cannot read alone, and still does the others", async () => {
    const bad = put(".cursor/mcp.json", '{"mcpServers": {');
    const list = put(".gemini/settings.json", '{"mcpServers": []}');
    const wide = put("Library/Application Support/Code/User/mcp.json", "");
    writeFileSync(wide, Buffer.from([0xff, 0xfe, 0x7b, 0x00]));
    const good = put(".claude.json", "{}");
    const r = await run([], YES);
    expect(r.code).toBe(1);
    expect(r.err.match(/Left as it is/g)).toHaveLength(3);
    expect(readFileSync(bad, "utf8")).toBe('{"mcpServers": {');
    expect(readFileSync(list, "utf8")).toBe('{"mcpServers": []}');
    expect(readFileSync(wide)).toEqual(Buffer.from([0xff, 0xfe, 0x7b, 0x00]));
    expect(readFileSync(good, "utf8")).toContain("recordist");
  });

  it("stops at a file that changes while it asks", async () => {
    const f = put(".cursor/mcp.json", "{}");
    const r = await run(["cursor"], { confirm: async () => { writeFileSync(f, '{"a":1}'); return true; } });
    expect(r.code).toBe(1);
    expect(r.err).toContain("changed while setup was running");
    expect(tree()).toEqual({ ".cursor/mcp.json": '{"a":1}' });
  });

  it("opens no connection, and its modules import nothing that could", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    put(".cursor/mcp.json", "{}");
    await run([], YES);
    await run(["--undo"]);
    expect(fetch).not.toHaveBeenCalled();
    for (const f of ["setup.ts", "setup-edit.ts"]) {
      const src = readFileSync(path.join(__dirname, "../src", f), "utf8");
      const from = [...src.matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
      expect(from.filter((m) => !["node:fs", "node:os", "node:path", "node:readline/promises", "node:util", "./config.js", "./setup-edit.js", "./version.js"].includes(m!)), f).toEqual([]);
    }
  });
});

describe("the person's say", () => {
  it("says where what is read goes before the question, in a dry run, and where nobody can answer", async () => {
    put(".cursor/mcp.json", "{}");
    const line = "what they read goes to their provider";
    let asked = false;
    await run([], { confirm: async () => { asked = true; return false; } });
    expect(asked).toBe(true);
    for (const r of [await run([], { confirm: async () => false }), await run(["--dry-run"]), await run([]), await run(["--yes"]), await run(["cursor", "--yes"])]) {
      expect(r.out).toContain(line);
      expect(r.out.indexOf(line)).toBeLessThan(Math.max(r.out.indexOf("Nothing was written"), r.out.indexOf("Wrote ")));
    }
  });

  it("with nobody there, --yes writes only the assistants it names", async () => {
    put(".cursor/mcp.json", "{}");
    put(".gemini/settings.json", "{}");
    const before = tree();
    expect(await run(["--yes"])).toMatchObject({ code: 1, out: expect.stringContaining(NOBODY) });
    expect(tree()).toEqual(before);
    expect((await run(["cursor", "--yes"])).code).toBe(0);
    expect(Object.keys(tree())).toEqual([".cursor/mcp.json", ".cursor/mcp.json.recordist-backup", ".gemini/settings.json"]);
  });

  it("keeps no copy of Claude Code's file, whose account details stay in one place, and undo works after it is written again", async () => {
    const f = put(".claude.json", '{\n  "oauthAccount": { "emailAddress": "ana@example.com" }\n}\n');
    await run(["claude-code", "--yes"]);
    expect(Object.entries(tree()).filter(([, t]) => t.includes("ana@example.com")).map(([n]) => n)).toEqual([".claude.json"]);
    expect(readFileSync(`${f}.recordist-note`, "utf8")).toBe("had no mcpServers\n");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), numStartups: 3 }));
    expect((await run(["--undo"])).code).toBe(0);
    expect(JSON.parse(readFileSync(f, "utf8"))).toEqual({ oauthAccount: { emailAddress: "ana@example.com" }, numStartups: 3 });
    expect(Object.keys(tree())).toEqual([".claude.json"]);
  });

  it("leaves a file set to read-only alone, for setup and for undo", async () => {
    const f = put(".cursor/mcp.json", "{}");
    chmodSync(f, 0o444);
    const r = await run(["cursor", "--yes"]);
    expect(r).toMatchObject({ code: 1, err: expect.stringContaining("it is set to read-only") });
    expect(tree()).toEqual({ ".cursor/mcp.json": "{}" });
    chmodSync(f, 0o644);
    await run(["cursor", "--yes"]);
    chmodSync(f, 0o444);
    const written = tree();
    const u = await run(["--undo"]);
    expect(u.code).toBe(1);
    expect(u.out).not.toContain("put the file back");
    expect(tree()).toEqual(written);
  });

  it("leaves a link that leads nowhere alone", async () => {
    mkdirSync(path.join(home, ".cursor"));
    const link = path.join(home, ".cursor/mcp.json");
    symlinkSync(path.join(home, "gone.json"), link);
    const r = await run(["cursor", "--yes"]);
    expect(r).toMatchObject({ code: 1, err: expect.stringContaining("it is a link to a file that is not there") });
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(tree()).toEqual({});
  });

  for (const text of ["{}", null]) {
    it(`two setups at once: the second leaves the first one's ${text === null ? "note" : "backup"} in place`, async () => {
      if (text !== null) put(".cursor/mcp.json", text);
      const second = await run(["cursor"], { confirm: async () => { expect((await run(["cursor", "--yes"])).code).toBe(0); return true; } });
      expect(second).toMatchObject({ code: 1, err: expect.stringContaining("changed while setup was running") });
      expect(existsSync(path.join(home, `.cursor/mcp.json.recordist-${text === null ? "created" : "backup"}`))).toBe(true);
      expect((await run(["--undo"])).code).toBe(0);
      expect(tree()).toEqual(text === null ? {} : { ".cursor/mcp.json": "{}" });
    });
  }

  it("a backup out of date, from an entry the person took out, is replaced by the file as it is now", async () => {
    const f = put(".cursor/mcp.json", "{}");
    await run(["cursor", "--yes"]);
    writeFileSync(f, '{"a":1}');
    await run(["cursor", "--yes"]);
    expect(readFileSync(`${f}.recordist-backup`, "utf8")).toBe('{"a":1}');
    await run(["--undo"]);
    expect(tree()).toEqual({ ".cursor/mcp.json": '{"a":1}' });
  });
});

describe("running it again, and undoing later", () => {
  it("is quiet the second time, and a newer version changes its own entry only", async () => {
    const f = put(".cursor/mcp.json", OTHERS);
    const g = put(".codex/config.toml", TOML);
    await run([], YES);
    const once = tree();
    expect((await run([], YES)).out).toContain("Nothing to change.");
    expect(tree()).toEqual(once);
    expect((await run([], { ...YES, version: "10.0.0" })).code).toBe(0);
    expect(readFileSync(f, "utf8")).toBe(once[".cursor/mcp.json"]!.replace("9.9.9", "10.0.0"));
    await run(["--undo"]);
    expect(readFileSync(f, "utf8")).toBe(OTHERS);
    expect(readFileSync(g, "utf8")).toBe(TOML);
  });

  it("undo keeps what the assistant wrote after setup, and takes out the entry alone", async () => {
    const f = put(".claude.json", '{\n  "numStartups": 1\n}\n');
    const g = put(".codex/config.toml", TOML);
    await run([], YES);
    writeFileSync(f, readFileSync(f, "utf8").replace('"numStartups": 1', '"numStartups": 2'));
    writeFileSync(g, `${readFileSync(g, "utf8")}\n[new]\na = 1\n`);
    const r = await run(["--undo"]);
    expect(r.code, r.err).toBe(0);
    expect(JSON.parse(readFileSync(f, "utf8"))).toEqual({ numStartups: 2 });
    expect(readFileSync(g, "utf8")).toBe(`${TOML}\n[new]\na = 1\n`);
    expect(Object.keys(tree())).toEqual([".claude.json", ".codex/config.toml"]);
  });

  it("undo does not bring back a file the person deleted", async () => {
    const f = put(".cursor/mcp.json", OTHERS);
    await run([], YES);
    rmSync(f);
    expect((await run(["--undo"])).out).toContain("The file as it was:");
    expect(existsSync(f)).toBe(false);
    expect(existsSync(`${f}.recordist-backup`)).toBe(true);
  });
});

describe("the edits themselves", () => {
  const E = { command: "npx", args: ["x"] };
  it.each([
    ["empty", ""], ["blank", " \n"], ["an empty object", "{}"], ["an empty object, open", "{\n}\n"], ["one line", '{"a":1}'],
    ["one line with servers", '{"mcpServers":{"a":{}},"z":[1,{"b":null}]}'], ["one line, no servers in it", '{"mcpServers":{},"z":1}'],
    ["tabs", '{\n\t"a": 1\n}'], ["CRLF", '{\r\n  "a": 1,\r\n  "mcpServers": {\r\n    "q": {}\r\n  }\r\n}\r\n'], ["a byte order mark", '\ufeff{\n  "a": 1\n}'],
    ["only a comment", "{\n  // nothing yet\n}\n"], ["a comment in empty servers", '{\n  "mcpServers": { /* none */ }\n}\n'],
    ["words like the key in a string", '{\n  "s": "\\"mcpServers\\": {",\n  "__proto__": 1\n}'],
  ])("add then remove gives the same settings: %s", (_n, text) => {
    const added = addJsonServer(text, "mcpServers", "recordist", E);
    expect(added).toContain('"recordist"');
    if (text.includes("\r\n")) expect(added.replace(/\r\n/g, "")).not.toContain("\n");
    const back = removeJsonServer(added, "mcpServers", "recordist", !/"mcpServers":/.test(text));
    const read = (t: string): unknown => JSON.parse(t.replace(/^\ufeff/, "").replace(/\/\/.*$|\/\*.*?\*\//gm, "").trim() || "{}");
    expect(read(back)).toEqual(read(text));
  });

  it("refuses a second server of the name, and what is not an object", () => {
    expect(() => addJsonServer('{"mcpServers":{"recordist":{}}}', "mcpServers", "recordist", E)).toThrow(/already/);
    for (const t of ["[]", "1", '{"mcpServers":null}', "{a:1}", '{"a":1} x']) expect(() => addJsonServer(t, "mcpServers", "recordist", E), t).toThrow();
    for (const t of ["[mcp_servers.recordist]\n", '[mcp_servers."recordist"]\n', "[mcp_servers.recordist.env]\n", 'mcp_servers.recordist.command = "x"\n']) expect(() => addTomlServer(t, "recordist", E), t).toThrow(/already/);
    expect(addTomlServer('# [mcp_servers.recordist]\na = 1', "recordist", E)).toContain("a = 1\n\n[mcp_servers.recordist]\n");
  });

  it("codex: undo refuses when the person added a line to our table, and works with a comment or a table after it", async () => {
    for (const mine of ["startup_timeout_sec = 30\n", '\n# slow at home\nenv = { A = "b" }\n']) {
      const f = put(".codex/config.toml", TOML);
      await run(["codex", "--yes"]);
      const now = readFileSync(f, "utf8") + mine;
      writeFileSync(f, now);
      const r = await run(["codex", "--undo"]);
      expect(r).toMatchObject({ code: 1, err: expect.stringContaining("the recordist table was changed since; run: codex mcp remove recordist") });
      expect(readFileSync(f, "utf8")).toBe(now);
      rmSync(path.join(home, ".codex"), { recursive: true });
    }
    for (const rest of ["", "\n# mine\n", "\n# mine\n[new]\na = 1\n"]) expect(removeTomlServer(`${TOML}\n${TOML_BLOCK}${rest}`, "recordist", NPX)).toBe(TOML + rest);
  });

  it("says what else reads Codex's file before the question, whenever codex is among the names, and not otherwise", async () => {
    const line = "Codex keeps its servers in ~/.codex/config.toml. Other OpenAI apps on this device that read that file can reach Recordist too.\n";
    let said = "";
    const ask = async (argv: string[]): Promise<string> => {
      said = "";
      await setupCommand(argv, { stdout: (s) => { said += s; }, stderr: () => {}, env: {}, platform: "darwin", home, version: "9.9.9", confirm: async (q) => { said += q; return false; } });
      return said;
    };
    put(".codex/config.toml", TOML);
    for (const argv of [["codex"], ["cursor", "codex"], []]) {
      const s = await ask(argv);
      expect(s.indexOf(line), argv.join(" ")).toBeGreaterThan(-1);
      expect(s.indexOf(line)).toBeLessThan(s.indexOf("Write this?"));
    }
    expect((await run(["codex", "--dry-run"])).out).toContain(line);
    expect(await ask(["cursor"])).not.toContain("OpenAI");
    expect((await run(["codex", "--yes"])).out).toContain(line);
    // Connected already, and asked beside another.
    const s = await ask(["codex", "cursor"]);
    expect(s).toContain("Already connected");
    expect(s.indexOf(line)).toBeGreaterThan(-1);
    expect(s.indexOf(line)).toBeLessThan(s.indexOf("Write this?"));
  });

  it("undo keeps a comment the person wrote above the entry after ours", () => {
    const first = addJsonServer('{\n  "mcpServers": {}\n}\n', "mcpServers", "recordist", E);
    const text = first.replace(/\n    \}\n  \}/, '\n    }, // ours, with a comma\n    // theirs, keep\n    "b": {}\n  }');
    expect(text).toContain("theirs");
    const back = removeJsonServer(text, "mcpServers", "recordist", false);
    expect(back).toContain('    // theirs, keep\n    "b": {}\n');
    expect(back).not.toContain("recordist");
    const plain = first.replace(/\n    \}\n  \}/, '\n    },\n    // theirs, keep\n    "b": {}\n  }');
    expect(removeJsonServer(plain, "mcpServers", "recordist", false)).toBe('{\n  "mcpServers": {\n    // theirs, keep\n    "b": {}\n  }\n}\n');
  });

  it("the arguments and the help", async () => {
    expect(parseSetupArgs(["claude"]).chosen.map((a) => a.id)).toEqual(["claude-desktop", "claude-code"]);
    expect((await run(["--nope"])).code).toBe(2);
    expect((await run(["siri"])).err).toContain("Unknown assistant: siri");
    expect((await run(["--help"])).out).toContain("--undo");
    expect(HELP).toContain("npx @recordist/gateway setup");
  });
});
