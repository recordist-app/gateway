/**
 * Text edits for `setup` (src/setup.ts): add, update and take out one server entry in an assistant's settings file and
 * leave every other character of it alone. The files are the person's own, often with comments, their own spacing or a
 * sign-in inside, so nothing is parsed and written out again: a small JSON reader (comments and trailing commas
 * allowed) finds the place, the entry's text goes in there, and the result is read back and compared before it is used.
 */
import { isDeepStrictEqual } from "node:util";

/** The file is one this module will not edit; the message says why, in words for the person. */
export class CannotEdit extends Error {}

interface Node {
  start: number;
  end: number;
  value: unknown;
  members?: Member[];
}
interface Member {
  key: string;
  start: number;
  node: Node;
}

function parse(text: string): Node {
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  const fail = (): never => {
    throw new CannotEdit(`it is not JSON that can be read (near line ${text.slice(0, i).split("\n").length})`);
  };
  const skip = (): void => {
    for (;;) {
      while (/[ \t\r\n]/.test(text[i] ?? "")) i++;
      if (text.startsWith("//", i)) {
        const nl = text.indexOf("\n", i);
        i = nl < 0 ? text.length : nl;
      } else if (text.startsWith("/*", i)) {
        const close = text.indexOf("*/", i + 2);
        if (close < 0) fail();
        i = close + 2;
      } else return;
    }
  };
  const scalar = (re: RegExp): unknown => {
    re.lastIndex = i;
    const m = re.exec(text);
    if (!m) return fail();
    try {
      const v: unknown = JSON.parse(m[0]);
      i = re.lastIndex;
      return v;
    } catch {
      return fail();
    }
  };
  const STRING = /"(?:[^"\\]|\\.)*"/y;
  const WORD = /[-+.\w]+/y;
  const read = (depth: number): Node => {
    if (depth > 200) fail();
    skip();
    const start = i;
    if (text[i] === "{") {
      i++;
      const members: Member[] = [];
      const value = Object.create(null) as Record<string, unknown>;
      for (;;) {
        skip();
        if (text[i] === "}") { i++; break; }
        const at = i;
        const key = scalar(STRING) as string;
        skip();
        if (text[i] !== ":") fail();
        i++;
        const node = read(depth + 1);
        members.push({ key, start: at, node });
        value[key] = node.value;
        skip();
        if (text[i] === ",") i++;
        else if (text[i] !== "}") fail();
      }
      return { start, end: i, value, members };
    }
    if (text[i] === "[") {
      i++;
      const value: unknown[] = [];
      for (;;) {
        skip();
        if (text[i] === "]") { i++; break; }
        value.push(read(depth + 1).value);
        skip();
        if (text[i] === ",") i++;
        else if (text[i] !== "]") fail();
      }
      return { start, end: i, value };
    }
    const value = scalar(text[i] === '"' ? STRING : WORD);
    return { start, end: i, value };
  };
  const root = read(0);
  skip();
  if (i < text.length) fail();
  return root;
}

const eolOf = (text: string): string => (text.includes("\r\n") ? "\r\n" : "\n");
const last = (o: Node, key: string): Member | undefined => o.members?.filter((m) => m.key === key).at(-1);
const plain = (v: unknown): unknown => JSON.parse(JSON.stringify(v));

/** Everything a caller needs to know about the servers a JSON settings file already has. */
export function readJsonServers(text: string, key: string): Record<string, unknown> {
  if (text.replace(/^\ufeff/, "").trim() === "") return {};
  const root = parse(text);
  if (!root.members) throw new CannotEdit("it does not hold a JSON object");
  const servers = last(root, key);
  if (!servers) return {};
  if (!servers.node.members) throw new CannotEdit(`its "${key}" is not a JSON object`);
  return plain(servers.node.value) as Record<string, unknown>;
}

/** Whether the settings have `key` at the top, whatever is in it. */
export function hasTopKey(text: string, key: string): boolean {
  return text.replace(/^\ufeff/, "").trim() !== "" && last(parse(text), key) !== undefined;
}

/** The white space before `at` when nothing else stands before it on its line; otherwise null. */
function lineIndent(text: string, at: number): string | null {
  const from = text.lastIndexOf("\n", at - 1) + 1;
  const before = text.slice(from, at);
  return from > 0 && /^[ \t]*$/.test(before) ? before : null;
}

function insertMember(text: string, o: Node, key: string, value: unknown, unit: string, objectIndent: string): string {
  const eol = eolOf(text);
  const render = (indent: string): string =>
    `${JSON.stringify(key)}: ${JSON.stringify(value, null, unit).split("\n").join(eol + indent)}`;
  const compact = `${JSON.stringify(key)}:${JSON.stringify(value)}`;
  const end = o.members!.at(-1);
  if (end) {
    const indent = lineIndent(text, end.start);
    const add = indent === null ? `,${compact}` : `,${eol}${indent}${render(indent)}`;
    return text.slice(0, end.node.end) + add + text.slice(end.node.end);
  }
  const inner = text.slice(o.start + 1, o.end - 1);
  // One long line stays one line, unless the object is all there is.
  if (!text.includes("\n") && o.start > 0) return `${text.slice(0, o.start + 1)}${compact}${text.slice(o.start + 1)}`;
  const indent = objectIndent + unit;
  const tail = inner.trim() === "" ? eol + objectIndent + text.slice(o.end - 1) : text.slice(o.start + 1);
  return `${text.slice(0, o.start + 1)}${eol}${indent}${render(indent)}${tail}`;
}

/** The text with `name` added under `key` ("mcpServers"; "servers" in VS Code). Every other character stays where it was. */
export function addJsonServer(text: string, key: string, name: string, entry: object): string {
  if (text.replace(/^\ufeff/, "").trim() === "") return `${JSON.stringify({ [key]: { [name]: entry } }, null, 2)}\n`;
  const before = readJsonServers(text, key);
  if (name in before) throw new CannotEdit(`it already has a server named ${name}`);
  const root = parse(text);
  const first = root.members![0];
  const unit = (first && lineIndent(text, first.start)) || "  ";
  const servers = last(root, key);
  const out = servers
    ? insertMember(text, servers.node, name, entry, unit, lineIndent(text, servers.start) ?? "")
    : insertMember(text, root, key, { [name]: entry }, unit, "");
  const want = plain(root.value) as Record<string, unknown>;
  want[key] = { ...before, [name]: entry };
  if (!isDeepStrictEqual(plain(parse(out).value), want)) throw new CannotEdit("the entry could not be placed in it safely");
  return out;
}

/** The text with `name` taken out of `key`, for a file that changed after setup wrote it. */
export function removeJsonServer(text: string, key: string, name: string, dropEmpty: boolean): string {
  const root = parse(text);
  const servers = last(root, key);
  const found = servers && last(servers.node, name);
  if (!servers || !found) return text;
  const only = servers.node.members!.length === 1 && dropEmpty;
  const out = only ? cut(text, root, servers) : cut(text, servers.node, found);
  const want = plain(root.value) as Record<string, Record<string, unknown>>;
  if (only) delete want[key];
  else delete want[key]![name];
  if (!isDeepStrictEqual(plain(parse(out).value), want)) throw new CannotEdit("the entry could not be taken out of it safely");
  return out;
}

function cut(text: string, o: Node, m: Member): string {
  const at = o.members!.indexOf(m);
  const prev = o.members![at - 1];
  const next = o.members![at + 1];
  if (prev) return text.slice(0, prev.node.end) + text.slice(m.node.end);
  if (next) {
    // To just past our own comma: a comment above the next entry is the person's.
    const comma = /^(?:\s|\/\/[^\n]*\n|\/\*[\s\S]*?\*\/)*,/.exec(text.slice(m.node.end))![0];
    const end = m.node.end + comma.length;
    const indent = lineIndent(text, m.start);
    const line = /^[ \t]*\r?\n/.exec(text.slice(end));
    if (indent !== null && line) return text.slice(0, m.start - indent.length) + text.slice(end + line[0].length);
    return text.slice(0, m.start) + text.slice(end).replace(/^[ \t]+/, "");
  }
  const rest = text.slice(m.node.end, o.end - 1).replace(/^\s*,/, "");
  return text.slice(0, o.start + 1) + (rest.trim() === "" ? "" : rest) + text.slice(o.end - 1);
}

// ---- Codex's config.toml ------------------------------------------------------

const quoted = (key: string): string => `(?:${key}|"${key}"|'${key}')`;
const code = (text: string): string => text.split(/\r?\n/).filter((l) => !/^\s*#/.test(l)).join("\n");

export function tomlBlock(name: string, entry: { command: string; args: string[] }, eol = "\n"): string {
  return [`[mcp_servers.${name}]`, `command = ${JSON.stringify(entry.command)}`, `args = [${entry.args.map((a) => JSON.stringify(a)).join(", ")}]`, ""].join(eol);
}

/** True when the file names the server, as a table or with dotted keys. */
export function tomlHas(text: string, name: string): boolean {
  return new RegExp(String.raw`^[ \t]*(?:\[[ \t]*)?${quoted("mcp_servers")}[ \t]*\.[ \t]*${quoted(name)}[ \t]*[\].=]`, "m").test(code(text));
}

/** The text with the server's table after everything that is there, which is where a new table is always allowed. */
export function addTomlServer(text: string, name: string, entry: { command: string; args: string[] }): string {
  if (tomlHas(text, name)) throw new CannotEdit(`it already has a server named ${name}`);
  // mcp_servers as one inline value, or as dotted keys, is a form a table cannot always be added to.
  if (new RegExp(String.raw`^[ \t]*${quoted("mcp_servers")}[ \t]*[.=]`, "m").test(code(text))) {
    throw new CannotEdit("it writes mcp_servers in a form a new table cannot be added to");
  }
  const eol = eolOf(text);
  const gap = text === "" ? "" : text.endsWith("\n") ? eol : eol + eol;
  return text + gap + tomlBlock(name, entry, eol);
}

export function removeTomlServer(text: string, name: string, entry: { command: string; args: string[] }): string {
  if (!tomlHas(text, name)) return text;
  const eol = eolOf(text);
  const block = tomlBlock(name, entry, eol);
  const at = text.indexOf(block);
  // A line the person added to the table would fall to the table before it, so the table must end where ours does.
  const after = at < 0 ? undefined : text.slice(at + block.length).split(/\r?\n/).find((l) => !/^\s*(?:#|$)/.test(l));
  const out = at < 0 ? text : text.slice(0, at).replace(/(\r?\n)\r?\n$/, "$1") + text.slice(at + block.length);
  if (at < 0 || (after !== undefined && !/^\s*\[/.test(after)) || tomlHas(out, name)) throw new CannotEdit(`the ${name} table was changed since; run: codex mcp remove ${name}`);
  return out;
}
