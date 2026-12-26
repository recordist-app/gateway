#!/usr/bin/env node
/**
 * recordist-gateway CLI.
 *
 *   recordist-gateway            MCP over stdio (Claude Desktop / Claude Code / Cursor)
 *   recordist-gateway --http     MCP over Streamable HTTP on 127.0.0.1:47322/mcp
 *   recordist-gateway --a2a      A2A agent on 127.0.0.1:47323
 *   recordist-gateway --all      stdio + HTTP + A2A
 *   recordist-gateway --doctor   diagnose data dir / DB / token / app reachability
 *   recordist-gateway --version
 *   recordist-gateway setup      connect the assistants on this device (--dry-run, --undo; see setup.ts)
 *   recordist-gateway azure-devops push ...   action items to Azure DevOps work items (dry run unless --yes)
 */
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { existsSync, statSync } from "node:fs";

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { createA2AServer } from "./a2a.js";
import {
  AZURE_DEVOPS_BASE_URL,
  AZURE_DEVOPS_HELP,
  AZURE_DEVOPS_TOKEN_ENV,
  azureDevOpsBaseUrl,
  planWorkItems,
  pushWorkItems,
  renderPlan,
  validateName,
} from "./azure-devops.js";
import { DEFAULT_A2A_PORT, DEFAULT_MCP_HTTP_PORT, loadConfig, type GatewayConfig } from "./config.js";
import { ApiClient, createRecordistData, SqliteReader } from "./data/index.js";
import type { RecordistData } from "./data/types.js";
import { createMcpHttpServer, listen } from "./http.js";
import { formatDate } from "./format.js";
import { createMcpServer } from "./mcp.js";
import { runSetup } from "./setup.js";
import { packageVersion } from "./version.js";

export interface CliOptions {
  stdio: boolean;
  http: boolean;
  a2a: boolean;
  doctor: boolean;
  version: boolean;
  help: boolean;
  httpPort: number;
  a2aPort: number;
  host: string;
}

export function parseArgs(argv: string[]): CliOptions {
  const o: CliOptions = {
    stdio: false,
    http: false,
    a2a: false,
    doctor: false,
    version: false,
    help: false,
    httpPort: DEFAULT_MCP_HTTP_PORT,
    a2aPort: DEFAULT_A2A_PORT,
    host: "127.0.0.1",
  };
  const takeValue = (i: number, flag: string): string => {
    const v = argv[i + 1];
    if (v === undefined) throw new Error(`${flag} requires a value`);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const [flag, inline] = a.includes("=") ? (a.split("=", 2) as [string, string]) : [a, undefined];
    switch (flag) {
      case "--stdio": o.stdio = true; break;
      case "--http": o.http = true; break;
      case "--a2a": o.a2a = true; break;
      case "--all": o.stdio = o.http = o.a2a = true; break;
      case "--doctor": o.doctor = true; break;
      case "--version": case "-v": o.version = true; break;
      case "--help": case "-h": o.help = true; break;
      case "--http-port": o.httpPort = Number(inline ?? takeValue(i++, flag)); break;
      case "--a2a-port": o.a2aPort = Number(inline ?? takeValue(i++, flag)); break;
      case "--host": o.host = inline ?? takeValue(i++, flag); break;
      default:
        throw new Error(`Unknown option: ${a} (try --help)`);
    }
  }
  if (!o.http && !o.a2a && !o.doctor && !o.version && !o.help) o.stdio = true;
  if (!Number.isInteger(o.httpPort) || !Number.isInteger(o.a2aPort)) throw new Error("Ports must be integers");
  return o;
}

export const HELP = `@recordist/gateway v${packageVersion()}: MCP server + A2A agent for Recordist

Usage:
  npx @recordist/gateway setup              Connect the assistants on this device (see setup --help)
  npx -y @recordist/gateway                 MCP over stdio (default)
  npx -y @recordist/gateway --http          MCP over Streamable HTTP  http://127.0.0.1:${DEFAULT_MCP_HTTP_PORT}/mcp
  npx -y @recordist/gateway --a2a           A2A agent                 http://127.0.0.1:${DEFAULT_A2A_PORT}/
  npx -y @recordist/gateway --all           stdio + --http + --a2a
  npx -y @recordist/gateway --doctor        Print diagnostics and exit
  npx -y @recordist/gateway --version
  npx -y @recordist/gateway azure-devops push --meeting latest --org <org> --project <project>
                                            Action items to Azure DevOps work items (see azure-devops --help)

With npx, always use the scoped name @recordist/gateway. After
npm i -g @recordist/gateway the same command is recordist-gateway.

Options:
  --http-port <n>   Streamable HTTP port (default ${DEFAULT_MCP_HTTP_PORT})
  --a2a-port <n>    A2A port (default ${DEFAULT_A2A_PORT})
  --host <addr>     Bind address for --http and --a2a (default 127.0.0.1). It exists
                    for containers; do not expose it on a network interface.

--http and --a2a answer only requests that carry "Authorization: Bearer <api_token>"
(the A2A Agent Card excepted); they will not start without a token, and neither
will --all (stdio included). Plain stdio needs no token.

Environment:
  RECORDIST_DATA_DIR    Override the data directory (contains recordist.db and api_token)
  RECORDIST_API_URL     Override the local API base URL (default http://127.0.0.1:47321)
  RECORDIST_API_TOKEN   Override the bearer token (default: read from <data>/api_token)
`;

const log = (msg: string): void => {
  process.stderr.write(`[recordist-gateway] ${msg}\n`);
};

export async function doctor(config: GatewayConfig = loadConfig()): Promise<{ text: string; ok: boolean }> {
  const lines: string[] = [];
  const dbExists = existsSync(config.dbPath);
  const tokenExists = existsSync(config.tokenPath);
  let tokenMode = "";
  if (tokenExists) {
    try {
      const mode = statSync(config.tokenPath).mode & 0o777;
      tokenMode = ` (mode ${mode.toString(8)}${mode & 0o077 ? "; consider chmod 600" : ""})`;
    } catch { /* ignore */ }
  }
  const api = new ApiClient({ baseUrl: config.apiUrl, token: config.apiToken });
  let reachable = false;
  let healthLine = "unreachable (app not running?)";
  try {
    const h = await api.health();
    reachable = h.ok && h.authenticated;
    healthLine = h.authenticated
      ? `ok: app v${h.version}, recording ${h.recording.active ? `active (${h.recording.meeting_id ?? "?"})` : "idle"}`
      : `app v${h.version} answers, but the token was not accepted: ${config.apiToken ? `it changed (Remove everything issues a new one): copy ${config.tokenPath} again or set RECORDIST_API_TOKEN` : `no token: pair from Recordist → Settings → Integrations (8-digit code) or copy ${config.tokenPath}`}`;
  } catch (err) {
    healthLine = `unreachable: ${err instanceof Error ? err.message : String(err)}`;
  }
  let dbLine = dbExists ? "found" : "missing";
  if (dbExists) {
    try {
      const r = new SqliteReader({ dbPath: config.dbPath });
      const n = (await r.listMeetings({ limit: 1 })).length;
      dbLine = `found, readable, FTS5 ${r.ftsAvailable ? "available" : "NOT available (LIKE fallback)"}, ${n ? "has meetings" : "no meetings yet"}`;
      r.close();
    } catch (err) {
      dbLine = `found, but failed to open: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  // loadConfig ignores a blank RECORDIST_API_TOKEN and falls back to the file, so trim here as well.
  const tokenFromEnv = Boolean(process.env.RECORDIST_API_TOKEN?.trim());
  const tokenSource = tokenFromEnv ? "RECORDIST_API_TOKEN" : config.tokenPath;

  lines.push(`recordist-gateway v${packageVersion()}  (node ${process.version}, ${process.platform})`);
  lines.push(`data dir:    ${config.dataDir}${process.env.RECORDIST_DATA_DIR ? "  [RECORDIST_DATA_DIR]" : ""}`);
  lines.push(`database:    ${config.dbPath}: ${dbLine}`);
  lines.push(`api token:   ${config.apiToken ? (tokenFromEnv ? "present [RECORDIST_API_TOKEN]" : `present (${config.tokenPath})${tokenMode}`) : `missing (${config.tokenPath})`}`);
  lines.push(`local api:   ${config.apiUrl}: ${healthLine}`);
  lines.push(`mode:        ${reachable ? "api (full read/write)" : dbExists ? "sqlite fallback (read-only; recording controls unavailable)" : "NO DATA SOURCE"}`);
  // --http and --a2a check every caller against this same token and refuse to start without one.
  lines.push(`http / a2a:  ${config.apiToken
    ? `token required: callers must send "Authorization: Bearer <token>" with the token from ${tokenSource} (the A2A Agent Card stays public)`
    : "will not start: they require the api token and there is none; --all exits too, stdio included, so run with no flags for stdio, which needs no token"}`);
  return { text: lines.join("\n"), ok: reachable || dbExists };
}

export interface AzureDevOpsIo {
  stdout: (s: string) => void;
  stderr: (s: string) => void;
  env?: NodeJS.ProcessEnv;
  /** Injected in tests; otherwise opened from loadConfig(). */
  data?: RecordistData;
  fetch?: typeof fetch;
}

export interface AzureDevOpsArgs {
  help: boolean;
  command: string | null;
  meeting: string | null;
  org: string | null;
  project: string | null;
  type: string;
  all: boolean;
  yes: boolean;
}

export function parseAzureDevOpsArgs(argv: string[]): AzureDevOpsArgs {
  const o: AzureDevOpsArgs = { help: false, command: null, meeting: null, org: null, project: null, type: "Task", all: false, yes: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const eq = a.startsWith("--") ? a.indexOf("=") : -1;
    const flag = eq > 0 ? a.slice(0, eq) : a;
    const inline = eq > 0 ? a.slice(eq + 1) : undefined;
    const value = (): string => {
      if (inline !== undefined) return inline;
      const v = argv[i + 1];
      if (v === undefined || v.startsWith("--")) throw new Error(`${flag} requires a value`);
      i++;
      return v;
    };
    const noValue = (): void => {
      if (inline !== undefined) throw new Error(`${flag} takes no value`);
    };
    switch (flag) {
      case "--help": case "-h": noValue(); o.help = true; break;
      case "--meeting": o.meeting = value(); break;
      case "--org": o.org = value(); break;
      case "--project": o.project = value(); break;
      case "--type": o.type = value(); break;
      case "--all": noValue(); o.all = true; break;
      case "--yes": noValue(); o.yes = true; break;
      default:
        if (!a.startsWith("-") && o.command === null) { o.command = a; break; }
        throw new Error(`Unknown option: ${a} (try azure-devops --help)`);
    }
  }
  return o;
}

/** `recordist-gateway azure-devops ...`; returns the exit code. */
export async function azureDevOpsCommand(argv: string[], io: AzureDevOpsIo): Promise<number> {
  let args: AzureDevOpsArgs;
  try {
    args = parseAzureDevOpsArgs(argv);
  } catch (err) {
    io.stderr(`${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }
  if (args.help || args.command === null) { io.stdout(AZURE_DEVOPS_HELP); return args.help ? 0 : 2; }
  if (args.command !== "push") { io.stderr(`Unknown command: ${args.command} (try azure-devops --help)\n`); return 2; }

  const env = io.env ?? process.env;
  let org: string, project: string, type: string, baseUrl: string;
  try {
    if (!args.meeting) throw new Error("--meeting is missing: give a meeting id, or latest.");
    if (args.yes && args.meeting === "latest") throw new Error("--yes needs the meeting's id, as the dry run printed it.");
    org = validateName("organization", args.org ?? undefined);
    project = validateName("project", args.project ?? undefined);
    type = validateName("work item type", args.type);
    baseUrl = azureDevOpsBaseUrl(env);
  } catch (err) {
    io.stderr(`${err instanceof Error ? err.message : String(err)}\n`);
    return 2;
  }
  if (baseUrl !== AZURE_DEVOPS_BASE_URL) io.stderr(`Test override: sending to ${baseUrl}\n`);
  const token = env[AZURE_DEVOPS_TOKEN_ENV]?.trim() ?? "";
  if (args.yes && !token) {
    io.stderr(`${AZURE_DEVOPS_TOKEN_ENV} is not set, so nothing was sent. Make a personal access token with Work Items: Read & write (see azure-devops --help) and set it for this command.\n`);
    return 2;
  }

  const data = io.data ?? createRecordistData(loadConfig(env), args.yes ? "azure_devops" : undefined);
  try {
    let meetingId = args.meeting;
    if (meetingId === "latest") {
      const recent = await data.listMeetings({ limit: 20 });
      const done = recent.find((m) => m.status !== "recording");
      if (!done) { io.stderr("No finished meeting was found.\n"); return 1; }
      meetingId = done.id;
    }
    const meeting = await data.getMeeting(meetingId);
    if (!meeting) { io.stderr(`Meeting not found: ${meetingId}\n`); return 1; }
    const transcript = await data.getTranscript(meeting.id);
    const plan = planWorkItems(meeting, meeting.action_items, transcript, { includeDone: args.all });
    if (!plan.length) {
      io.stdout(`"${meeting.title}" has no ${args.all ? "" : "open "}action items, so there is nothing to create.\n`);
      return 0;
    }
    const where = `organization ${org}, project ${project}`;
    if (!args.yes) {
      io.stdout(
        `From "${meeting.title}", ${formatDate(meeting.started_at)}, meeting id ${meeting.id}, ` +
          `${plan.length} work item${plan.length === 1 ? "" : "s"} (${type}) would be created in Azure DevOps, ${where}:\n\n` +
          `${renderPlan(plan)}\n\nNothing was sent. To create exactly these, run it again with --meeting ${meeting.id} --yes.\n`,
      );
      return 0;
    }
    const result = await pushWorkItems(plan, { org, project, type, token, baseUrl, fetch: io.fetch });
    for (const c of result.created) io.stdout(`Created work item ${c.id}: ${c.title}\n  ${c.url ?? "(no link returned)"}\n`);
    if (result.failed) {
      io.stderr(
        `Created ${result.created.length} of ${plan.length}. Stopped at "${result.failed.title}": ${result.failed.message} ` +
          `The rest were not sent.` +
          (result.created.length ? ` Running this again would create the first ${result.created.length} again.` : "") +
          `\n`,
      );
      return 1;
    }
    io.stdout(`Created ${result.created.length} work item${result.created.length === 1 ? "" : "s"} in ${where}.\n`);
    return 0;
  } catch (err) {
    io.stderr(`${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  } finally {
    if (!io.data) await data.close();
  }
}

export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  if (argv[0] === "azure-devops") {
    process.exitCode = await azureDevOpsCommand(argv.slice(1), {
      stdout: (s) => process.stdout.write(s),
      stderr: (s) => process.stderr.write(s),
    });
    return;
  }
  if (argv[0] === "setup") {
    process.exitCode = await runSetup(argv.slice(1));
    return;
  }
  let opts: CliOptions;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 2;
    return;
  }
  if (opts.help) { process.stdout.write(HELP); return; }
  if (opts.version) { process.stdout.write(`${packageVersion()}\n`); return; }
  if (opts.doctor) {
    const d = await doctor();
    process.stdout.write(d.text + "\n");
    process.exitCode = d.ok ? 0 : 1;
    return;
  }

  const config = loadConfig();
  const token = config.apiToken;
  if ((opts.http || opts.a2a) && !token) {
    log(`--http and --a2a need the API token to check every caller, and there is none: ${config.tokenPath} is missing and RECORDIST_API_TOKEN is not set. Open Recordist once, then try again.${opts.stdio ? " Nothing was started, stdio included; run with no flags for stdio alone, which needs no token." : ""}`);
    process.exitCode = 1;
    return;
  }
  const data = createRecordistData(config);
  const version = packageVersion();
  const closers: Array<() => Promise<void> | void> = [() => data.close()];

  const reachable = await data.probe(true);
  log(`data dir ${config.dataDir}; app ${reachable ? "reachable" : "not reachable"} → ${data.mode} mode`);
  if (!reachable && !SqliteReader.exists(config.dbPath)) {
    log(`warning: ${config.dbPath} not found and the app is not running; reads will fail until either is available`);
  }

  if (opts.http) {
    const server = createMcpHttpServer({
      createServer: () => createMcpServer(data, { version }),
      token: token!,
      port: opts.httpPort,
      host: opts.host,
      log,
    });
    const { port } = await listen(server, opts.httpPort, opts.host);
    log(`MCP Streamable HTTP listening on http://${opts.host}:${port}/mcp (Authorization: Bearer <api_token> required)`);
    closers.push(() => new Promise<void>((r) => server.close(() => r())));
  }

  if (opts.a2a) {
    const server = createA2AServer({ data, version, token: token!, port: opts.a2aPort, host: opts.host, log });
    const { port } = await listen(server, opts.a2aPort, opts.host);
    log(`A2A agent listening on http://${opts.host}:${port}/ (card: /.well-known/agent.json; Authorization: Bearer <api_token> required)`);
    closers.push(() => new Promise<void>((r) => server.close(() => r())));
  }

  let stdioDone: Promise<void> | undefined;
  if (opts.stdio) {
    const server = createMcpServer(data, { version });
    const transport = new StdioServerTransport();
    stdioDone = new Promise<void>((resolve) => {
      transport.onclose = () => resolve();
    });
    await server.connect(transport);
    log("MCP stdio transport ready");
    closers.push(() => server.close());
  }

  const shutdown = async (signal: string) => {
    log(`${signal} received, shutting down`);
    for (const c of closers.reverse()) {
      try { await c(); } catch { /* ignore */ }
    }
    process.exit(0);
  };
  process.once("SIGINT", () => void shutdown("SIGINT"));
  process.once("SIGTERM", () => void shutdown("SIGTERM"));

  if (stdioDone) {
    await stdioDone;
    await shutdown("stdin closed");
  }
}

const isDirectRun = (() => {
  try {
    // npm installs the command as a symlink (node_modules/.bin/recordist-gateway → dist/cli.js), so
    // resolve the real path before comparing; the old basename check failed through the shim and
    // the server silently did nothing when launched with `npx -y @recordist/gateway`.
    const entry = process.argv[1];
    if (!entry) return false;
    const self = fileURLToPath(import.meta.url);
    let real = entry;
    try { real = realpathSync(entry); } catch { /* keep as is */ }
    if (real === self) return true;
    return self.endsWith(entry.replace(/\\/g, "/").split("/").pop()!);
  } catch {
    return false;
  }
})();

if (isDirectRun) {
  main().catch((err) => {
    log(`fatal: ${err instanceof Error ? err.stack ?? err.message : String(err)}`);
    process.exit(1);
  });
}
