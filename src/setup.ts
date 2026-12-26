/**
 * `recordist-gateway setup`: connects the assistants on this device to the record.
 *
 * It finds each supported assistant's own settings file, shows what it will write, asks, writes one entry named
 * `recordist`, and says what changed. `--undo` puts the file back as it was. It opens no connection, reads nothing of
 * the record (it only looks whether recordist.db exists) and does not need the Recordist app to be open.
 *
 * Beside each file it writes, it leaves one of three, and --undo acts only where one is there and takes it away again:
 *   <file>.recordist-backup    the file as it was
 *   <file>.recordist-created   the file did not exist; holds the folder setup made for it, if it made one
 *   <file>.recordist-note      Claude Code only: whether the file had an "mcpServers" key, and nothing else. That file
 *                              holds the person's account and is written again by Claude Code all the time, so a copy
 *                              would keep their details twice and could never be an exact way back.
 *
 * Where each file is, from each assistant's documentation as read on 22 Dec 2026:
 *   Claude Desktop   modelcontextprotocol.io/docs/develop/connect-local-servers
 *   Claude Code      code.claude.com/docs/en/mcp and /en/settings (user scope, ~/.claude.json)
 *   Codex            learn.chatgpt.com/docs/extend/mcp (OpenAI's desktop app, the CLI and the IDE extension share config.toml)
 *   Cursor           cursor.com/docs/mcp
 *   VS Code          the user's own mcp.json, key "servers": what `code --add-mcp` of 1.139.1 writes. The documentation
 *                    also names ~/.copilot/mcp-config.json, which that version reads only as a discovery source, off by default
 *   Gemini CLI       geminicli.com/docs/tools/mcp-server
 */
import {
  chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { isDeepStrictEqual } from "node:util";

import { resolveDataDir } from "./config.js";
import { CannotEdit, addJsonServer, addTomlServer, hasTopKey, readJsonServers, removeJsonServer, removeTomlServer, tomlBlock, tomlHas } from "./setup-edit.js";
import { packageVersion } from "./version.js";

export const SERVER_NAME = "recordist";
const PACKAGE = "@recordist/gateway";
const BACKUP = ".recordist-backup";
const CREATED = ".recordist-created";
const NOTE = ".recordist-note";
const HAD = "had mcpServers\n";
const HAD_NOT = "had no mcpServers\n";

export interface SetupIo {
  stdout: (s: string) => void;
  stderr: (s: string) => void;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  home?: string;
  version?: string;
  /** Asks the person; null when nobody is there to answer. */
  confirm?: ((question: string) => Promise<boolean>) | null;
}

interface Place {
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  home: string;
}

interface Entry {
  type?: string;
  command: string;
  args: string[];
}

interface Assistant {
  id: string;
  aliases: string[];
  name: string;
  format: "json" | "toml";
  /** The top-level key a JSON settings file lists its servers under. */
  key: string;
  /** The file holds the person's account, so no copy of it is kept. */
  noCopy?: boolean;
  /** Every place its settings file can be, the documented one first. */
  files(p: Place): string[];
  /** Folders or files that are there when the assistant is. */
  signs(p: Place): string[];
  entry(version: string): Entry;
  next: string;
  /** Said before the question: what else reads the file. */
  alsoReads?: string;
}

const npx = (version: string): Entry => ({ command: "npx", args: ["-y", `${PACKAGE}@${version}`] });
const dirs = (parent: string, match: RegExp): string[] => {
  try {
    return readdirSync(parent).filter((n) => match.test(n)).sort().map((n) => path.join(parent, n));
  } catch {
    return [];
  }
};
const envDir = (value: string | undefined, fallback: string): string => (value?.trim() ? path.resolve(value.trim()) : fallback);

const claudeDirs = ({ env, platform, home }: Place): string[] => {
  if (platform === "darwin") return [path.join(home, "Library", "Application Support", "Claude")];
  if (platform !== "win32") return [path.join(home, ".config", "Claude")];
  const local = env.LOCALAPPDATA ?? path.join(home, "AppData", "Local");
  // The documented folder first. Windows keeps an installed package's files in a folder of its own, and people report
  // the settings in these two (github.com/anthropics/claude-code/issues/26073), so a file found there is written too.
  return [
    path.join(env.APPDATA ?? path.join(home, "AppData", "Roaming"), "Claude"),
    ...dirs(path.join(local, "Claude-Data"), /claude/i),
    ...dirs(path.join(local, "Packages"), /claude_/i).map((d) => path.join(d, "LocalCache", "Roaming", "Claude")),
  ];
};
const codexHome = ({ env, home }: Place): string => envDir(env.CODEX_HOME, path.join(home, ".codex"));
const geminiHome = ({ env, home }: Place): string => path.join(envDir(env.GEMINI_CLI_HOME, home), ".gemini");
const claudeCodeFile = ({ env, home }: Place): string => path.join(envDir(env.CLAUDE_CONFIG_DIR, home), ".claude.json");
const codeUserDir = ({ env, platform, home }: Place): string =>
  platform === "darwin" ? path.join(home, "Library", "Application Support", "Code", "User")
    : platform === "win32" ? path.join(env.APPDATA ?? path.join(home, "AppData", "Roaming"), "Code", "User")
      : path.join(home, ".config", "Code", "User");

const AGAIN = "Quit it and open it again, then ask.";

export const ASSISTANTS: Assistant[] = [
  {
    id: "claude-desktop", aliases: ["claude"], name: "Claude (desktop app)", format: "json", key: "mcpServers",
    files: (p) => claudeDirs(p).map((d) => path.join(d, "claude_desktop_config.json")),
    signs: claudeDirs,
    entry: npx,
    next: "Quit Claude completely and open it again, then ask.",
  },
  {
    id: "claude-code", aliases: ["claude"], name: "Claude Code", format: "json", key: "mcpServers", noCopy: true,
    files: (p) => [claudeCodeFile(p)],
    signs: (p) => [claudeCodeFile(p), envDir(p.env.CLAUDE_CONFIG_DIR, path.join(p.home, ".claude"))],
    entry: (v) => ({ type: "stdio", ...npx(v) }),
    next: "Start a new session, then ask.",
  },
  {
    id: "codex", aliases: [], name: "Codex", format: "toml", key: "mcp_servers",
    files: (p) => [path.join(codexHome(p), "config.toml")],
    signs: (p) => [codexHome(p)],
    alsoReads: "Codex keeps its servers in ~/.codex/config.toml. Other OpenAI apps on this device that read that file can reach Recordist too.",
    entry: npx,
    next: AGAIN,
  },
  {
    id: "cursor", aliases: ["grok-build"], name: "Cursor", format: "json", key: "mcpServers",
    files: (p) => [path.join(p.home, ".cursor", "mcp.json")],
    signs: (p) => [path.join(p.home, ".cursor")],
    entry: (v) => ({ type: "stdio", ...npx(v) }),
    next: AGAIN,
  },
  {
    id: "vscode", aliases: ["vs-code", "copilot"], name: "VS Code", format: "json", key: "servers",
    files: (p) => [path.join(codeUserDir(p), "mcp.json")],
    signs: (p) => [codeUserDir(p)],
    entry: (v) => ({ type: "stdio", ...npx(v) }),
    next: AGAIN,
  },
  {
    id: "gemini", aliases: ["gemini-cli"], name: "Gemini CLI", format: "json", key: "mcpServers",
    files: (p) => [path.join(geminiHome(p), "settings.json")],
    signs: (p) => [geminiHome(p)],
    entry: npx,
    next: "Start gemini again, then ask.",
  },
];

const NAMES = "claude (both), claude-desktop, claude-code, codex, cursor, vscode, gemini";

export const SETUP_HELP = `Connect the assistants on this device to the record Recordist keeps here.

Usage:
  npx ${PACKAGE} setup                  every assistant found; shows what it will write, then asks
  npx ${PACKAGE} setup claude cursor    only the ones you name
  npx ${PACKAGE} setup --dry-run        shows what it would write, and writes nothing
  npx ${PACKAGE} setup --undo           puts each settings file back as it was

Names: ${NAMES}

Options:
  --yes, -y    write without asking; away from a terminal, name the assistants too

Setup changes one settings file per assistant and sends nothing anywhere. Each file is kept beside
itself as <file>${BACKUP} until you undo, except Claude Code's, which holds your account: for that
one it keeps no copy, and undo takes the entry out.
`;

interface Args {
  undo: boolean;
  dryRun: boolean;
  yes: boolean;
  help: boolean;
  named: boolean;
  chosen: Assistant[];
}

export function parseSetupArgs(argv: string[]): Args {
  const o: Args = { undo: false, dryRun: false, yes: false, help: false, named: false, chosen: ASSISTANTS };
  const names: string[] = [];
  for (const a of argv) {
    if (a === "--undo") o.undo = true;
    else if (a === "--dry-run") o.dryRun = true;
    else if (a === "--yes" || a === "-y") o.yes = true;
    else if (a === "--help" || a === "-h") o.help = true;
    else if (a.startsWith("-")) throw new Error(`Unknown option: ${a} (try setup --help)`);
    else names.push(a.toLowerCase());
  }
  for (const n of names) {
    if (!ASSISTANTS.some((a) => a.id === n || a.aliases.includes(n))) throw new Error(`Unknown assistant: ${n}. Names: ${NAMES}`);
  }
  if (names.length) {
    o.named = true;
    o.chosen = ASSISTANTS.filter((a) => names.some((n) => a.id === n || a.aliases.includes(n)));
  }
  return o;
}

// ---- files --------------------------------------------------------------------

/** Something has this name: a file, a folder, or a link, even one that leads nowhere. */
const present = (file: string): boolean => lstatSync(file, { throwIfNoEntry: false }) !== undefined;

/** The file's text, or null when there is no file. Refuses a file that is not UTF-8, since writing would change it. */
function readText(file: string): string | null {
  if (!existsSync(file)) {
    if (present(file)) throw new CannotEdit("it is a link to a file that is not there");
    return null;
  }
  const bytes = readFileSync(file);
  const text = bytes.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(bytes)) throw new CannotEdit("it is not saved as UTF-8 text");
  return text;
}

/** A file made read-only is one the person does not want changed; replacing it would get past that. */
function assertWritable(file: string): void {
  if (existsSync(file) && (statSync(file).mode & 0o200) === 0) throw new CannotEdit("it is set to read-only");
}

/** Replaces the file in one step, through a link if it is one, with the permissions it had, if it still says `expected`. */
function replaceFile(file: string, expected: string | null, text: string): void {
  assertWritable(file);
  const target = existsSync(file) ? realpathSync(file) : file;
  const mode = existsSync(target) ? statSync(target).mode & 0o777 : 0o600;
  const tmp = `${target}.recordist-${process.pid}.tmp`;
  try {
    writeFileSync(tmp, text, { flag: "wx", mode });
    chmodSync(tmp, mode);
    if (readText(file) !== expected) throw new CannotEdit("it changed while setup was running; run setup again");
    renameSync(tmp, target);
  } finally {
    rmSync(tmp, { force: true });
  }
}

const add = (a: Assistant, text: string, entry: Entry): string =>
  a.format === "toml" ? addTomlServer(text, SERVER_NAME, entry) : addJsonServer(text, a.key, SERVER_NAME, entry);

/** What the settings already say about Recordist: nothing, an entry setup wrote (with its version), or the person's own. */
function connected(a: Assistant, text: string): null | { name: string; version: string | null } {
  const pinned = (s: string): string | undefined => /@recordist\/gateway@([0-9][\w.+-]*)/.exec(s)?.[1];
  if (a.format === "toml") {
    const live = text.split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join("\n");
    if (!tomlHas(text, SERVER_NAME)) return live.includes(PACKAGE) ? { name: "a name of your own", version: null } : null;
    const block = live.slice(live.search(/^[ \t]*\[[ \t]*mcp_servers\.recordist\]/m));
    const v = pinned(block);
    return { name: SERVER_NAME, version: v && live.includes(tomlBlock(SERVER_NAME, a.entry(v))) ? v : null };
  }
  const servers = readJsonServers(text, a.key);
  const own = servers[SERVER_NAME];
  if (own !== undefined) {
    const v = pinned(JSON.stringify(own));
    return { name: SERVER_NAME, version: v && isDeepStrictEqual(own, JSON.parse(JSON.stringify(a.entry(v)))) ? v : null };
  }
  const other = Object.entries(servers).find(([, s]) => JSON.stringify(s)?.includes(PACKAGE));
  return other ? { name: other[0], version: null } : null;
}

interface Plan {
  assistant: Assistant;
  file: string;
  before: string | null;
  after: string;
  /** Set when an entry setup wrote earlier only gets this version. */
  from?: string;
}

const message = (err: unknown): string => {
  const code = (err as NodeJS.ErrnoException)?.code;
  if (code === "EACCES" || code === "EPERM" || code === "EROFS") return "this account may not change it";
  return err instanceof Error ? err.message : String(err);
};

function show(a: Assistant, entry: Entry): string {
  const text = a.format === "toml"
    ? tomlBlock(SERVER_NAME, entry).trimEnd()
    : `"${a.key}": ${JSON.stringify({ [SERVER_NAME]: entry }, null, 2)}`;
  return text.split("\n").map((l) => `    + ${l}`).join("\n");
}

const byHand = (a: Assistant, entry: Entry): string => `  To connect it yourself, add this to the file:\n${show(a, entry)}\n`;

/** `recordist-gateway setup ...`; returns the exit code. */
export async function setupCommand(argv: string[], io: SetupIo): Promise<number> {
  let args: Args;
  try {
    args = parseSetupArgs(argv);
  } catch (err) {
    io.stderr(`${message(err)}\n`);
    return 2;
  }
  if (args.help) { io.stdout(SETUP_HELP); return 0; }
  const env = io.env ?? process.env;
  const platform = io.platform ?? process.platform;
  const place: Place = { env, platform, home: io.home ?? (platform !== "win32" && env.HOME ? env.HOME : homedir()) };
  if (args.undo) return undo(args, place, io);

  const version = io.version ?? packageVersion();
  const plans: Plan[] = [];
  let failed = false;
  let already = 0;
  const alsoReads = new Set<string>();
  for (const a of args.chosen) {
    if (!args.named && !a.signs(place).some(present)) continue;
    if (a.alsoReads) alsoReads.add(a.alsoReads);
    const all = a.files(place);
    const there = all.filter(present);
    for (const file of there.length ? there : [all.find((f) => existsSync(path.dirname(f))) ?? all[0]!]) {
      const entry = a.entry(version);
      try {
        const before = readText(file);
        const has = before === null ? null : connected(a, before);
        if (has && (has.version === null || has.version === version)) {
          already++;
          io.stdout(`${a.name}\n  ${file}\n  Already connected, as ${has.name}. Nothing to change.\n\n`);
          continue;
        }
        assertWritable(file);
        if (has) {
          const after = before!.replace(`"${PACKAGE}@${has.version}"`, `"${PACKAGE}@${version}"`);
          if (connected(a, after)?.version !== version) throw new CannotEdit("its recordist entry could not be updated safely");
          plans.push({ assistant: a, file, before, after, from: has.version! });
          io.stdout(`${a.name}\n  ${file}\n  Changes the recordist entry from ${has.version} to ${version}.\n\n`);
          continue;
        }
        plans.push({ assistant: a, file, before, after: add(a, before ?? "", entry) });
        io.stdout(
          `${a.name}\n  ${file}\n  ${before === null ? "There is no such file yet. Makes it, with this in it:" : "Adds this and leaves the rest of the file as it is:"}\n${show(a, entry)}\n${keeps(a, file, before)}\n`,
        );
      } catch (err) {
        failed = true;
        io.stderr(`${a.name}\n  ${file}\n  Left as it is: ${message(err)}.\n${byHand(a, entry)}\n`);
      }
    }
  }

  if (!plans.length) {
    if (!already && !failed) {
      io.stdout(`No supported assistant was found for this account. Name one to connect it anyway: ${NAMES}.\n`);
      return 1;
    }
    if (already) io.stdout(record(env));
    return failed ? 1 : 0;
  }
  io.stdout("The assistants above will be able to read your calls when you ask them, and what they read goes to their provider.\n");
  for (const line of alsoReads) io.stdout(`${line}\n`);
  if (args.dryRun) { io.stdout("Nothing was written. Run it again without --dry-run to write it.\n"); return failed ? 1 : 0; }
  // With nobody there, --yes is a yes only to the assistants it names: whoever wrote it may not know what else is here.
  if (!io.confirm && !(args.yes && args.named)) {
    io.stdout("Nothing was written, since nobody is here to say yes. Run it in a terminal, or name the assistants and add --yes.\n");
    return 1;
  }
  if (!args.yes && !(await io.confirm!("Write this? [y/N] "))) { io.stdout("Nothing was written.\n"); return 0; }

  for (const p of plans) {
    try {
      write(p);
      io.stdout(
        `Wrote ${p.file}\n` +
          (p.before === null || p.from || p.assistant.noCopy ? "" : `  The file as it was: ${p.file}${BACKUP}\n`) +
          `  Next, for ${p.assistant.name}: ${p.assistant.next}\n`,
      );
    } catch (err) {
      failed = true;
      io.stderr(`Left ${p.file} as it is: ${message(err)}.\n${byHand(p.assistant, p.assistant.entry(version))}`);
    }
  }
  io.stdout(`\n${record(env)}To put everything back: npx ${PACKAGE} setup --undo\n`);
  return failed ? 1 : 0;
}

/** What is kept beside the file, said before the question. */
function keeps(a: Assistant, file: string, before: string | null): string {
  if (before === null) return `  Keeps a note beside it, so that undo can remove it: ${file}${CREATED}\n`;
  if (a.noCopy) return `  Keeps no copy of this file, since it holds your account; only a note for undo: ${file}${NOTE}\n`;
  return `  Keeps the file as it is now, beside it: ${file}${BACKUP}\n`;
}

function write(p: Plan): void {
  assertWritable(p.file);
  if (p.from) { replaceFile(p.file, p.before, p.after); return; }
  // Looked at before any note is touched: another setup may have written the file since, and its notes are the way back.
  if (readText(p.file) !== p.before) throw new CannotEdit("it changed while setup was running; run setup again");
  const kind = p.before === null ? CREATED : p.assistant.noCopy ? NOTE : BACKUP;
  const note = p.file + kind;
  const made = p.before === null ? mkdirSync(path.dirname(p.file), { recursive: true }) : undefined;
  const text = p.before === null ? (made ?? "") : p.assistant.noCopy ? (hasTopKey(p.before, p.assistant.key) ? HAD : HAD_NOT) : p.before;
  // Notes left from an earlier setup whose entry is gone are out of date. One that says what this one would say stays:
  // it may be another setup's, at work now.
  for (const k of [CREATED, BACKUP, NOTE]) {
    if (k === kind && existsSync(note) && (kind === CREATED || readFileSync(note, "utf8") === text)) continue;
    rmSync(p.file + k, { force: true });
  }
  let ours = false;
  try {
    try {
      writeFileSync(note, text, { flag: "wx", mode: kind === BACKUP ? statSync(p.file).mode & 0o777 : 0o600 });
      ours = true;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
    replaceFile(p.file, p.before, p.after);
  } catch (err) {
    // The note is somebody's way back when the entry got in after all, by another setup's hand.
    if (ours && !hasEntry(p.assistant, p.file)) rmSync(note, { force: true });
    throw err;
  }
}

function hasEntry(a: Assistant, file: string): boolean {
  try {
    const text = readText(file);
    return text !== null && connected(a, text) !== null;
  } catch {
    return false;
  }
}

/** Where the record is, by name only: setup never opens it. */
function record(env: NodeJS.ProcessEnv): string {
  return existsSync(path.join(resolveDataDir(env), "recordist.db"))
    ? 'Then ask, for example: "What did the client say about the deadline?"\n'
    : "Recordist has not been opened on this device yet. It is free: https://recordist.app/download?from=npm\n";
}

function undo(args: Args, place: Place, io: SetupIo): number {
  let found = 0;
  let failed = false;
  for (const a of args.chosen) {
    for (const file of a.files(place)) {
      const kept = existsSync(file + BACKUP);
      const noted = !kept && existsSync(file + NOTE);
      if (!kept && !noted && !existsSync(file + CREATED)) continue;
      found++;
      const said = (what: string): void => io.stdout(`${a.name}\n  ${file}\n  ${args.dryRun ? "Would do: " : ""}${what}\n`);
      try {
        const original = kept ? readText(file + BACKUP)! : null;
        const now = readText(file);
        const drop = (): void => { if (!args.dryRun) for (const k of [BACKUP, CREATED, NOTE]) rmSync(file + k, { force: true }); };
        if (now === null) {
          said(kept ? `the file is gone, so nothing was put back. The file as it was: ${file}${BACKUP}` : "the file is already gone.");
          if (!kept) drop();
          continue;
        }
        const has = connected(a, now);
        if (!has || has.name !== SERVER_NAME) {
          said("the recordist entry is already gone.");
          drop();
          continue;
        }
        assertWritable(file);
        // Unchanged since setup: the file goes back byte for byte, or goes away if setup made it.
        if (!noted && has.version && add(a, original ?? "", a.entry(has.version)) === now) {
          if (original === null) {
            said("removed the file, which setup had made.");
            if (!args.dryRun) removeCreated(file);
          } else {
            said("put the file back exactly as it was.");
            if (!args.dryRun) replaceFile(file, now, original);
          }
          drop();
          continue;
        }
        // Something else in it changed since, which is the person's or the assistant's: take out our entry alone.
        const without = a.format === "toml"
          ? removeTomlServer(now, SERVER_NAME, has.version ? a.entry(has.version) : { command: "", args: [] })
          : removeJsonServer(now, a.key, SERVER_NAME, noted ? readFileSync(file + NOTE, "utf8") === HAD_NOT : original === null || !hasTopKey(original, a.key));
        said(noted ? "took out the recordist entry and left the rest as it is now." : "took out the recordist entry and left the rest, which changed since setup, as it is now.");
        if (!args.dryRun) replaceFile(file, now, without);
        drop();
      } catch (err) {
        failed = true;
        io.stderr(`${a.name}\n  ${file}\n  Left as it is: ${message(err)}.\n`);
      }
    }
  }
  if (!found) io.stdout("Setup has changed nothing here that can be undone.\n");
  else if (args.dryRun) io.stdout("Nothing was changed.\n");
  return failed ? 1 : 0;
}

/** Takes away the file and the folders setup made for it, as long as they are empty. */
function removeCreated(file: string): void {
  const top = readFileSync(file + CREATED, "utf8");
  rmSync(file);
  rmSync(file + CREATED, { force: true });
  if (!top) return;
  for (let dir = path.dirname(file); dir.startsWith(top); dir = path.dirname(dir)) {
    try { rmdirSync(dir); } catch { return; }
  }
}

/** The command as the CLI runs it: a person at a terminal is asked, anything else is not taken for a yes. */
export function runSetup(argv: string[]): Promise<number> {
  const atTerminal = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  return setupCommand(argv, {
    stdout: (s) => process.stdout.write(s),
    stderr: (s) => process.stderr.write(s),
    confirm: atTerminal
      ? async (question) => {
          const rl = createInterface({ input: process.stdin, output: process.stdout });
          try { return /^\s*y(es)?\s*$/i.test(await rl.question(question)); } finally { rl.close(); }
        }
      : null,
  });
}
