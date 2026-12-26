# @recordist/gateway

[![Listed on mcpservers.org](https://mcpservers.org/badge.svg)](https://mcpservers.org/servers/recordist-app/gateway) [![Glama score](https://glama.ai/mcp/servers/recordist-app/gateway/badges/score.svg)](https://glama.ai/mcp/servers/recordist-app/gateway)

MCP server + A2A agent for **Recordist** (https://recordist.app), the app that
writes notes from your calls on-device, with no bot in the call. It lets Claude
Desktop, Claude Code, Cursor and other agents read and act on the meetings you
recorded, where they are kept.

Get the free Recordist app for Mac, Windows and Linux:
**https://recordist.app/download?from=npm**

- **Reads** (list, get, transcript, search, action items) work whether or not the
  Recordist app is running: the gateway talks to the app's local API when it is
  up and falls back to opening `recordist.db` read-only when it is not.
- **Actions** (start and stop recording, add a marker, regenerate notes) need the
  app. When it is not running they fail with `Recordist app is not running`.
- **Recording asks first.** `start_recording` starts at once only when
  **Allow agents to start recordings** is on in Recordist's Settings, then
  Integrations (off by default). Otherwise Recordist shows its own record card on
  screen, as it does for the Chrome extension and Stream Deck, and nothing
  records until the person answers it. Recordist 1.0.4 and earlier show that card
  only while the Chrome extension switch is on in Settings, then Detection; with
  both off, the agent is told the recording did not start and the person can
  start it in Recordist. `stop_recording` and `regenerate_notes`
  are marked destructive, so assistants that honour MCP's hints ask each time.
- **Where your meetings go.** The gateway itself talks only to the Recordist app on
  `127.0.0.1`, apart from `azure-devops push --yes`, which you run yourself and
  which sends to your own organization at `dev.azure.com`. It listens on loopback
  by default. What it returns goes to the AI assistant you connect, which may send
  it to its own cloud model.
  `regenerate_notes` has the app write notes with the provider set in Recordist's
  Settings → AI notes, which may also be a cloud service.

## Install

```bash
npx -y @recordist/gateway --doctor     # check data dir, DB, token, app
```

Requires Node 20+. `better-sqlite3` ships prebuilt binaries for common platforms.

## Connect an assistant

### One command

```bash
npx @recordist/gateway setup
```

It finds Claude (desktop app and Claude Code), Codex, Cursor, VS Code and
Gemini CLI on this device, shows the entry it will add to each settings file, and
writes it when you say yes. Other entries in the file stay as they are, and the
file is kept beside itself as
`<file>.recordist-backup`. Claude Code's file holds your account, so setup keeps
no copy of that one, and undo takes the entry out. It sends nothing anywhere, and
Recordist can be closed while it runs.

The assistants you connect can read your calls when you ask them, and what they
read goes to their provider. Setup says so and asks before it writes. In a script,
where nobody can answer, it writes only with `--yes` and the assistants' names.

```bash
npx @recordist/gateway setup claude       # only the one you name
npx @recordist/gateway setup --dry-run    # show it, write nothing
npx @recordist/gateway setup --undo       # put each file back as it was
```

| Assistant | Name | The file it changes |
|---|---|---|
| Claude, desktop app | `claude-desktop` | `claude_desktop_config.json` (macOS `~/Library/Application Support/Claude/`, Windows `%APPDATA%\Claude\`, Linux `~/.config/Claude/`) |
| Claude Code | `claude-code` | `~/.claude.json` |
| Codex | `codex` | `~/.codex/config.toml` |
| Cursor | `cursor` | `~/.cursor/mcp.json` |
| VS Code | `vscode` | `mcp.json` in the user folder (macOS `~/Library/Application Support/Code/User/`, Windows `%APPDATA%\Code\User\`, Linux `~/.config/Code/User/`) |
| Gemini CLI | `gemini` | `~/.gemini/settings.json` |

Codex keeps its servers in `~/.codex/config.toml`. Other OpenAI apps on this device
that read that file can reach Recordist too.

If the file changed after setup, `--undo` takes out the Recordist entry and
leaves the rest as it is now. The entry names the gateway's exact version, so run
`setup` again to move to a newer one. To write an entry yourself, use the sections
below.

### Claude Desktop: the extension

The Recordist extension installs in Claude Desktop in one step and needs no
configuration. Double-click `recordist-<version>.mcpb` (build it as in
[Claude Desktop Extension](#claude-desktop-extension)), or in Claude Desktop
open Settings → Extensions → Advanced settings → Install Extension… and choose
the file. Claude shows what the extension can do before you install it.

### Claude Desktop: by hand

`claude_desktop_config.json` (macOS: `~/Library/Application Support/Claude/`,
Windows: `%APPDATA%\Claude\`):

```json
{
  "mcpServers": {
    "recordist": {
      "command": "npx",
      "args": ["-y", "@recordist/gateway"]
    }
  }
}
```

### Claude Code

```bash
claude mcp add recordist -- npx -y @recordist/gateway
```

or, for the HTTP transport while `npx -y @recordist/gateway --http` is running (it needs
the app's API token, see [Authentication](#authentication)):

```bash
TOKEN="$(cat ~/Library/Application\ Support/app.recordist.desktop/api_token)"
claude mcp add --transport http recordist http://127.0.0.1:47322/mcp \
  --header "Authorization: Bearer $TOKEN"
```

### Claude Code plugin

This repository is also a Claude Code plugin marketplace. Its plugin, in
[`plugins/recordist`](plugins/recordist), holds four skills for working from the
record, and nothing else: it has no server and starts no command.

```
/plugin install recordist --marketplace recordist-app/gateway
```

On Claude Code before 2.1.275, add the marketplace first:
`/plugin marketplace add recordist-app/gateway`, then
`/plugin install recordist@recordist`.

The gateway is separate from the plugin, and the plugin neither contains it nor
adds it. The skills read the record in a conversation where the gateway's tools
are already connected.

### Cursor

`.cursor/mcp.json` (project) or `~/.cursor/mcp.json` (global):

```json
{
  "mcpServers": {
    "recordist": {
      "command": "npx",
      "args": ["-y", "@recordist/gateway"]
    }
  }
}
```

### Any Streamable HTTP client

```bash
npx -y @recordist/gateway --http          # http://127.0.0.1:47322/mcp
```

Send `Authorization: Bearer <api_token>` with every request.

### Authentication

The HTTP transport (`--http`) and the A2A agent (`--a2a`) answer only requests
that carry `Authorization: Bearer <api_token>`, where the token is the contents
of `<data>/api_token` (or `RECORDIST_API_TOKEN`), the same token the gateway
uses for the app's local API. A missing or wrong token gets `401` with
`WWW-Authenticate: Bearer` and nothing else. The one exception is the A2A Agent
Card, which stays public so clients can discover the scheme; it lists skills
only, never meetings. Neither mode starts when no token is available, and
neither does `--all`, stdio included: open Recordist once so it writes
`api_token`, or run with no flags for stdio alone. The stdio transport needs no
token, since only the assistant that launched it can talk to it. `--doctor` says
whether `--http` and `--a2a` will require the token or refuse to start.

## What the assistant gets

**Tools**

| Tool | Purpose |
|---|---|
| `list_meetings` | Recent meetings; optional `q`, `from`/`to`, `limit`/`offset` |
| `get_meeting` | One meeting with notes, action items and markers |
| `get_transcript` | Transcript as `json` \| `md` \| `srt` \| `vtt` \| `txt` |
| `search_meetings` | Full-text search across transcripts and notes (FTS5) |
| `get_action_items` | Action items, filter by `meeting_id` / `open_only` |
| `ask_meetings` | Ask a question; every point of the answer carries the exact sentence it rests on, who said it, the call and the time, and an answer nothing said supports says so and cites nothing. With a small model on the device the answer is the closest lines, marked `closest: true`, and not an answer in words. Reads the calls in `meeting_ids`, or the newest calls not filed under a client, with the provider set in Recordist; needs the app and Pro. A version of Recordist without it says so, and `search_meetings` still finds the words |
| `regenerate_notes` | Write the AI notes again (`summary`, `action_items`, `decisions`, …) with the provider set in Recordist; they replace the current notes, which Recordist keeps under Earlier notes (destructive); needs the app |
| `start_recording` | Record: starts at once with **Allow agents to start recordings** on (Settings → Integrations, off by default), otherwise shows Recordist's record card for the person to answer; needs the app |
| `stop_recording` | Stop the recording under way (destructive: hosts ask first); needs the app |
| `pause_recording` | Pauses the recording under way (`paused: true`); you resume it in Recordist; needs the app, 1.1.9 or later |
| `add_marker` | Bookmark the current moment; needs the app |
| `propose_action` | Recordist Agent: suggest an action on the record (draft the follow-up, mark a promise done, export a meeting). Nothing runs: the app shows a card that says exactly what will happen and waits for the person's Approve or Not now; needs the app and **Let connected assistants suggest actions** in Settings → Integrations → Recordist Agent |
| `action_status` | What became of a suggestion: `proposed`, `done`, `failed`, `declined` or `expired`, and nothing more; needs the app |

**Resources**: `recordist://meeting/{id}` (JSON) and
`recordist://meeting/{id}/transcript` (Markdown). The resource list shows the
50 most recent meetings.

**Prompts**: `summarize_meeting`, `draft_followup_email`, `weekly_review`,
`sprint_review_to_azure_devops` (see [Azure DevOps](#azure-devops)).

## Azure DevOps

After a sprint review, each open action item of the meeting can become an Azure
DevOps work item that carries the exact sentence said, quoted with the speaker
and the time. Recordist links each action item to the transcript line that says
it, so the quote is that line as the transcript has it, never a paraphrase. When
no line is linked, the work item says so and quotes nothing.

Each work item gets:

- **Title**: the action item (at most 255 characters)
- **Description**: the meeting's title and date, the owner if there is one, and
  "In the words said:" followed by the quoted line
- **Tags**: `Recordist`

There are two ways.

**1. The command.** It reads the meeting from your own devices and calls the
Azure DevOps REST API itself.

```bash
# Dry run: prints exactly what would be created, and sends nothing
npx -y @recordist/gateway azure-devops push --meeting latest --org acme --project Web

# Create them, with the meeting id the dry run printed
AZURE_DEVOPS_PAT=<token> npx -y @recordist/gateway azure-devops push --meeting <id> --org acme --project Web --yes
```

`--meeting` takes a meeting id or `latest`; `--yes` takes only the id, so what is
sent is the meeting the dry run showed. `--type` sets the work item type
(default `Task`, for example `"User Story"` or `Bug`). `--all` includes action
items already marked done. Without `--yes` the command prints the meeting's
title, date and id and ends with "Nothing was sent. To create exactly these, run
it again with --meeting <id> --yes." With `--yes` it prints each work item's id
and link. It creates each work item once and never retries: if one is refused,
it stops, says which were created, and that running it again would create those
again. An owner Recordist worked out from the line, rather than heard said, is
written as "Owner (worked out by Recordist, not said)".

**2. The prompt, with Microsoft's Azure DevOps MCP server.** Connect Microsoft's
server next to Recordist's in your assistant, either the remote one at
`https://mcp.dev.azure.com/{organization}` or the local one with
`npx -y @azure-devops/mcp {organization}`, then run the prompt
`sprint_review_to_azure_devops` (arguments `meeting_id` and `project`, both
optional). It has the assistant read the meeting with `get_meeting`,
`get_action_items` and `get_transcript`, show you the list first, and after your
yes create one work item per open action item with `wit_work_item_write` (action
`create`), adding the quote as a comment with `wit_work_item_comment_write`
(action `add`) only if you ask for it there too. The gateway itself sends nothing to
Azure DevOps in this way; the assistant does, with Microsoft's tools.

**What is sent, and where.** Only the titles and quoted lines you see in the dry
run, together with the meeting's title and date and the owner, straight from your
own devices to your own Azure DevOps organization at `dev.azure.com`. Nothing
goes to Recordist.

**The token** (for the command). In Azure DevOps open User settings, Personal
access tokens, New Token. Choose your organization and an expiry, pick Custom
defined, and under **Work Items** tick **Read & write** and nothing else. The
command reads it from `AZURE_DEVOPS_PAT` only, and an error never repeats it. The
gateway never writes it to disk or prints it. Typed inline it stays in your
shell's history; `read -rs AZURE_DEVOPS_PAT; export AZURE_DEVOPS_PAT` avoids that. If Azure DevOps refuses it, the
command says the token needs the scope Work Items: Read & write.

## A2A agent

```bash
npx -y @recordist/gateway --a2a           # http://127.0.0.1:47323/
```

Agent Card at `http://127.0.0.1:47323/.well-known/agent.json` (public, no
token; `authentication.schemes` is `["bearer"]`); skills mirror the tools above.
JSON-RPC 2.0 at `/` with `tasks/send`, `tasks/get`, `tasks/cancel` and
`tasks/sendSubscribe` (SSE); every JSON-RPC request needs
`Authorization: Bearer <api_token>`.

Natural-language tasks are routed to a skill with a small keyword router; every
completed task returns a **text** part and a **data** part with the structured
result. To skip the router, send a data part `{"skill": "...", "args": {...}}`.

```bash
TOKEN="$(cat ~/Library/Application\ Support/app.recordist.desktop/api_token)"

curl -s http://127.0.0.1:47323/ \
  -H "Authorization: Bearer $TOKEN" \
  -H 'content-type: application/json' \
  -d '{
    "jsonrpc": "2.0", "id": 1, "method": "tasks/send",
    "params": {
      "id": "task-1",
      "message": { "role": "user", "parts": [
        { "type": "text", "text": "What are my open action items from this week?" }
      ]}
    }
  }' | jq .result.artifacts[0].parts

# explicit skill call
curl -s http://127.0.0.1:47323/ -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{
  "jsonrpc":"2.0","id":2,"method":"tasks/send",
  "params":{"message":{"role":"user","parts":[
    {"type":"data","data":{"skill":"get_transcript","args":{"meeting_id":"01J…","format":"srt"}}}
  ]}}}'

# streaming
curl -N http://127.0.0.1:47323/ -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' -d '{
  "jsonrpc":"2.0","id":3,"method":"tasks/sendSubscribe",
  "params":{"message":{"role":"user","parts":[{"type":"text","text":"list my meetings from today"}]}}}'
```

## CLI

```
npx @recordist/gateway setup              connect the assistants on this device (--dry-run, --undo)
npx -y @recordist/gateway                 MCP over stdio (default)
npx -y @recordist/gateway --http          MCP over Streamable HTTP on 127.0.0.1:47322/mcp (bearer token)
npx -y @recordist/gateway --a2a           A2A agent on 127.0.0.1:47323 (bearer token)
npx -y @recordist/gateway --all           stdio + --http + --a2a (exits if there is no token)
npx -y @recordist/gateway --doctor        diagnostics: data dir, DB, token, app reachability, HTTP/A2A auth
npx -y @recordist/gateway --version
npx -y @recordist/gateway azure-devops push --meeting <id|latest> --org <org> --project <project> [--type Task] [--all] [--yes]
npx -y @recordist/gateway azure-devops --help
  --http-port <n>  --a2a-port <n>  --host <addr>
```

Always run it with npx by its scoped name, `@recordist/gateway`. A global
install (`npm i -g @recordist/gateway`) puts the same command on your path as
`recordist-gateway`.

`--host` binds `--http` and `--a2a` to another address and exists for
containers. Do not expose it on a network interface: the token would cross the
network in plain HTTP.

Logs go to stderr; stdout is reserved for the stdio MCP transport.

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `RECORDIST_DATA_DIR` | macOS `~/Library/Application Support/app.recordist.desktop`<br>Windows `%LOCALAPPDATA%\app.recordist.desktop`<br>Linux `~/.local/share/app.recordist.desktop` | Where `recordist.db` and `api_token` live |
| `RECORDIST_API_URL` | `http://127.0.0.1:47321` | Local API base URL |
| `RECORDIST_API_TOKEN` | contents of `<data>/api_token` | Bearer token for the local API, and the token `--http` and `--a2a` require from callers |
| `AZURE_DEVOPS_PAT` | none | Personal access token for `azure-devops push --yes` only (Work Items: Read & write) |

## How backend selection works

On each call the gateway probes `GET /v1/health` (800 ms timeout, result cached
for 5 s). If the app answers, the call goes to the API. Otherwise reads open
`<data>/recordist.db` read-only (the app's WAL is never written to)
and actions return `Recordist app is not running`. The database is opened with
`better-sqlite3` when its native binary matches the Node that runs the gateway,
and with `node:sqlite` (Node 22.13 and later) when it does not. If neither can
open it, the error says why for each. FTS5 (`segments_fts`) is used
for search when present, with a `LIKE` fallback otherwise.

## Security notes

- The gateway binds `127.0.0.1` by default. `--host` exists for containers; do
  not expose it on a network interface. The Streamable HTTP transport enables
  DNS-rebinding protection and only accepts its own Host (`127.0.0.1` or
  `localhost` by default). The A2A agent accepts only its own Host, no browser
  Origin unless allow-listed, and JSON-RPC POSTs only as `application/json`.
- The gateway itself talks only to the Recordist app on `127.0.0.1`, apart from
  `azure-devops push --yes`, which you run yourself and which sends to your own
  organization at `dev.azure.com`. What it returns goes to the AI assistant you
  connect, which may send it to its own cloud model, so connect only an assistant
  you trust with your meetings.
- `--http` and `--a2a` require `Authorization: Bearer <api_token>` on every
  request (the A2A Agent Card excepted), compared in constant time, so other
  user accounts on the device cannot read meetings through them. Programs
  running under your own account can read `api_token`, so the token does not
  separate them from you.
- The API token is read from `<data>/api_token`, which the app writes with
  mode `0600`. `--doctor` warns if the file is group/world readable. Never commit
  or share it; anyone with the token can control recording on that device.
- The SQLite database is opened read-only; the gateway never modifies it.
- No telemetry. The gateway makes no network calls other than to the Recordist
  app's local API, except `azure-devops push --yes` (to `dev.azure.com` only),
  which you run yourself.

## Changes in 0.3.0

- `setup` connects the assistants on this device with one command, shows what it will write and asks first. `setup --undo` puts each settings file back.
- Three skills in the Claude plugin: a stand-up from yesterday's calls, draft tickets with the quoted line, and a customer's exact words for an escalation.
- `pause_recording` pauses the recording under way, and you resume it in Recordist. It works with Recordist 1.1.9 or later.
- `ask_meetings` gives an answer in which every point carries the sentence it rests on, in a version of Recordist that has it.
- The package installs the exact versions it was tested with, and hono is raised to 4.13.28.

## Privacy

The gateway and the extension talk to the Recordist app on this device, on
`127.0.0.1`. One of the gateway's commands, `azure-devops push`, sends the action
items of a meeting you choose, with their quoted lines and owners and the
meeting's title and date, to the Azure DevOps organization you name, and only when
you add `--yes`.
The gateway and the extension send nothing to Recordist and have no telemetry.
What a tool returns goes to the assistant that called it, which may send it to its own
cloud model under its provider's terms.
Recordist's privacy policy: https://recordist.app/privacy

## Claude Desktop Extension

`mcpb/manifest.json` describes the extension in the
[MCP Bundle](https://github.com/modelcontextprotocol/mcpb) format. Build it with:

```bash
npm ci
bash scripts/build-mcpb.sh      # build/recordist-<version>.mcpb
```

The script compiles the gateway, installs the production dependencies at their
locked versions, leaves out `better-sqlite3` so the bundle carries no native
code, then validates and packs it with the official `@anthropic-ai/mcpb` CLI.
Claude Desktop runs the extension with the Node it ships, so reads with
Recordist closed use `node:sqlite`.

## Changes in 0.2.0

- Azure DevOps: `azure-devops push` turns a meeting's open action items into work items that quote the words said, with a dry run by default, and the prompt `sprint_review_to_azure_devops` does the same through Microsoft's Azure DevOps MCP server.

## Changes in 0.1.10

- On Windows the gateway finds your meetings without `RECORDIST_DATA_DIR`: it reads `%LOCALAPPDATA%\app.recordist.desktop`, where the Windows app keeps them (0.1.9 and earlier looked in `%APPDATA%`).

## Changes in 0.1.9

- The README says what Recordist is today: on Mac, Windows and Linux, notes written on-device.

## Changes in 0.1.8

- The Claude Desktop Extension: `mcpb/manifest.json`, `mcpb/icon.png` and
  `scripts/build-mcpb.sh`, which builds `recordist-<version>.mcpb`.
- A Claude Code plugin in `plugins/recordist`, listed by the marketplace in
  `.claude-plugin/marketplace.json`.
- Reads with the app closed fall back to `node:sqlite` when `better-sqlite3`
  cannot load, for example under a Node it was not built for. When neither can
  open `recordist.db`, the error names the reason for each instead of saying
  the file was not found.
- A 0.1.7 setup works as it is: the transports, the token checks and the tool
  names are unchanged.
- `start_recording` no longer just fails while **Allow agents to start
  recordings** is off (the default): it asks Recordist to show its own record
  card, and says that nothing records until the person answers it. "Record this
  call" now works with the safe default.
- `stop_recording` and `regenerate_notes` carry `destructiveHint`, so hosts ask
  before ending a recording or replacing the notes.
- `stop_recording` waits 30 seconds for the app (it answers once the last of
  the transcript is written) and, if no answer comes, asks the app again: a
  recording that has ended is reported as stopped, not as an error.
- Plain error words, and the README points to the download page instead of the
  early-access waiting list, which has closed.

## Changes in 0.1.7

- Security: dependency updates for advisories in @modelcontextprotocol/sdk and
  transitive packages. The SDK floor is now 1.31.0, the first version with the
  fix for GHSA-6qxp-vccf-f47h. Tools, transports and token checks are
  unchanged, so a 0.1.6 setup works as it is.

## Changes in 0.1.6

- The README and the package and plugin descriptions now say where meeting text
  goes. The gateway itself talks only to the Recordist app on `127.0.0.1` and
  listens on loopback by default. What it returns goes to the AI assistant you
  connect, which may send it to its own cloud model. Earlier versions said that
  nothing left your device. That was true of the gateway alone, and a cloud
  assistant sends what it reads to its provider.
- The README says the gateway binds `127.0.0.1` by default and that `--host`
  is for containers, where it used to say the gateway only ever binds
  `127.0.0.1`.
- The Recordist app was then described as available for Macs with Apple
  silicon, the only build published at the time.
- `start_recording` names the setting as the app shows it: **Allow agents to
  start recordings**, in Settings → Integrations.
- Every command in the README and in `--help` uses the scoped name,
  `npx -y @recordist/gateway`.
- Source comments point to the public
  [local API reference](https://recordist.app/developers/local-api).
- Tools, transports and token checks are unchanged, so a 0.1.5 setup works as
  it is.

## Changes in 0.1.5

- `--http` and `--a2a` now require `Authorization: Bearer <api_token>` on every
  request; a missing or wrong token gets `401`. The A2A Agent Card stays public
  and now lists `authentication.schemes: ["bearer"]`. If you used either mode,
  add the header to your client (see [Authentication](#authentication)). The
  stdio transport is unchanged.
- `--http` and `--a2a` refuse to start when no token is available
  (`<data>/api_token` missing and `RECORDIST_API_TOKEN` unset). So does
  `--all`, and it exits before stdio starts, so an assistant that launches the
  gateway with `--all` gets nothing. Without a token, launch it with no flags
  (stdio only).
- Library: `createMcpHttpServer` and `createA2AServer` now take a required
  `token` option (the app's api_token) and throw when it is missing or blank.
  Pass `loadConfig().apiToken`, as in [Library use](#library-use).
- `--doctor` reports whether `--http` and `--a2a` will require the token or
  refuse to start, and where the token comes from.
- The MCP HTTP transport answers `400` to an unparsable request path instead of
  ending the process (the A2A agent already did since 0.1.3).

## Development

```bash
npm install
npm run build      # tsc → dist/
npm test           # vitest
node dist/cli.js --doctor
```

## Library use

```ts
import { createRecordistData, createMcpServer } from "@recordist/gateway";

const data = createRecordistData();          // API with SQLite fallback
const server = createMcpServer(data);        // McpServer; attach any transport
```

The HTTP and A2A servers require a bearer token and throw without one:

```ts
import { createMcpHttpServer, createMcpServer, createRecordistData, listen, loadConfig } from "@recordist/gateway";

const config = loadConfig();                 // apiToken: <data>/api_token or RECORDIST_API_TOKEN
if (!config.apiToken) throw new Error("open Recordist once so it writes api_token");
const data = createRecordistData(config);
const http = createMcpHttpServer({
  createServer: () => createMcpServer(data),
  token: config.apiToken,                    // callers must send Authorization: Bearer <token>
});
await listen(http, 47322);
```

## About

The gateway is the small, open bridge between your AI assistant and the copy of
[Recordist](https://recordist.app) running on your own device. It contains no
app code and no keys; it can only reach the local API on the device it runs on.
Issues and questions: support@recordist.app. Security reports: security@recordist.app
(see SECURITY.md). Made by Recordist, an independent studio.
