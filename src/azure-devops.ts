/**
 * Azure DevOps: one work item per open action item of a meeting, carrying the words said.
 *
 * How an action item links to the words said: Recordist sets `source_ms` on an action item to the start of the
 * transcript segment that says it (ai::grounding in the app links each item to its line and records that segment's
 * start). So the quoted line is the segment whose `start_ms` equals `source_ms`, or, failing an exact match, the
 * segment that contains that moment. An item with no `source_ms`, or whose moment no segment covers, gets no quote and
 * its description says so: nothing is paraphrased and nothing is invented.
 *
 * `planWorkItems` is pure. `pushWorkItems` is the only sender: it creates one work item per call, never retries, and
 * stops at the first failure. The token is used only for the Authorization header and is never logged or echoed.
 */
import { formatDate, msToClock, speakerLabel } from "./format.js";
import type { ActionItem, MeetingSummary, Segment, Transcript } from "./types.js";

export const AZURE_DEVOPS_BASE_URL = "https://dev.azure.com";
/** Test-only override of the base URL; accepted only for a loopback address. */
export const AZURE_DEVOPS_BASE_URL_ENV = "RECORDIST_AZURE_DEVOPS_BASE_URL";
export const AZURE_DEVOPS_TOKEN_ENV = "AZURE_DEVOPS_PAT";
export const AZURE_DEVOPS_API_VERSION = "7.1";
export const WORK_ITEM_TAG = "Recordist";
export const TITLE_MAX = 255;
const REQUEST_TIMEOUT_MS = 30_000;

export interface QuotedLine {
  speaker: string;
  at_ms: number;
  /** `HH:MM:SS` from the start of the meeting. */
  at: string;
  /** The segment's text exactly as the transcript has it (trimmed at the ends only). */
  text: string;
}

export interface PlannedWorkItem {
  action_item_id: string;
  title: string;
  owner: string | null;
  /** True when Recordist worked the owner out from the line and nobody said it. */
  owner_worked_out: boolean;
  quoted: QuotedLine[];
  descriptionHtml: string;
  tags: string;
}

export interface PlanOptions {
  /** Include action items already marked done (default false). */
  includeDone?: boolean;
}

export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** One line, at most 255 characters (by code point, so a character is never cut in half). */
export function workItemTitle(text: string): string {
  const one = text.replace(/\s+/g, " ").trim();
  const chars = Array.from(one);
  return chars.length <= TITLE_MAX ? one : chars.slice(0, TITLE_MAX).join("").trimEnd();
}

/**
 * The transcript line(s) an action item came from, by its `source_ms`; empty when the data links none. When more than
 * one segment starts at that moment (the microphone and the system audio both at 0 ms, say), the one holding the row's
 * `quote` is kept; with no quote to tell them apart, all of them are.
 */
export function linkedSegments(item: Pick<ActionItem, "source_ms" | "quote">, transcript: Transcript | null | undefined): Segment[] {
  if (item.source_ms == null || !transcript) return [];
  const at = item.source_ms;
  const exact = transcript.segments.filter((s) => s.start_ms === at);
  if (exact.length > 1) {
    const quote = normaliseWords(item.quote ?? "");
    if (quote) {
      const holding = exact.filter((s) => normaliseWords(s.text).includes(quote));
      if (holding.length) return holding.slice(0, 1);
    }
  }
  if (exact.length) return exact;
  const within = transcript.segments.filter((s) => s.start_ms <= at && at < s.end_ms);
  return within.slice(0, 1);
}

function normaliseWords(s: string): string {
  return s.replace(/\s+/g, " ").trim().toLowerCase();
}

/** The owner line, saying so when Recordist worked the owner out rather than hearing it said. */
export function ownerLine(owner: string, workedOut: boolean): string {
  return workedOut ? `Owner (worked out by Recordist, not said): ${owner}` : `Owner: ${owner}`;
}

export function planWorkItems(
  meeting: Pick<MeetingSummary, "id" | "title" | "started_at">,
  actionItems: ActionItem[],
  transcript: Transcript | null | undefined,
  opts: PlanOptions = {},
): PlannedWorkItem[] {
  const out: PlannedWorkItem[] = [];
  for (const a of actionItems) {
    if (a.meeting_id && a.meeting_id !== meeting.id) continue;
    if (a.done && !opts.includeDone) continue;
    const title = workItemTitle(a.text);
    if (!title) continue;
    const quoted: QuotedLine[] = linkedSegments(a, transcript).map((s) => ({
      speaker: speakerLabel(s),
      at_ms: s.start_ms,
      at: msToClock(s.start_ms),
      text: s.text.trim(),
    }));
    const owner = a.owner && a.owner.trim() ? a.owner.trim() : null;
    const ownerWorkedOut = Boolean(owner && a.worked_out);
    const parts: string[] = [];
    parts.push(`<p>From the Recordist meeting <b>${escapeHtml(meeting.title)}</b>, ${escapeHtml(formatDate(meeting.started_at))}.</p>`);
    if (owner) parts.push(`<p>${escapeHtml(ownerLine(owner, ownerWorkedOut))}</p>`);
    if (quoted.length) {
      parts.push("<p>In the words said:</p>");
      parts.push(
        `<blockquote>${quoted
          .map((q) => `<p>[${escapeHtml(q.at)}] ${escapeHtml(q.speaker)}: ${escapeHtml(q.text)}</p>`)
          .join("")}</blockquote>`,
      );
    } else {
      parts.push("<p>No line of the transcript is linked to this action item.</p>");
    }
    out.push({ action_item_id: a.id, title, owner, owner_worked_out: ownerWorkedOut, quoted, descriptionHtml: parts.join(""), tags: WORK_ITEM_TAG });
  }
  return out;
}

// ---- names ----------------------------------------------------------------------

/**
 * An organization, project or work item type name: not empty, no slash or backslash, not dots alone, no control
 * characters, no space at either end. Organizations take no spaces at all; projects and types may have inner spaces
 * ("User Story"), which are URL-encoded.
 */
export function validateName(kind: "organization" | "project" | "work item type", value: string | undefined): string {
  const v = value ?? "";
  const fail = (why: string): never => { throw new Error(`The ${kind} name ${why}.`); };
  if (!v.trim()) fail("is missing");
  if (v !== v.trim()) fail("starts or ends with a space");
  if (/[/\\]/.test(v)) fail("cannot contain a slash");
  if (/^\.+$/.test(v)) fail("cannot be dots alone");
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(v)) fail("cannot contain control characters");
  if (kind === "organization" && /\s/.test(v)) fail("cannot contain spaces");
  if (/\s{2,}|[\t\n\r]/.test(v)) fail("cannot contain tabs, line breaks or double spaces");
  return v;
}

/** The base URL: https://dev.azure.com, or a loopback override from the test-only env var. */
export function azureDevOpsBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env[AZURE_DEVOPS_BASE_URL_ENV]?.trim();
  if (!raw) return AZURE_DEVOPS_BASE_URL;
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error(`${AZURE_DEVOPS_BASE_URL_ENV} is not a URL.`); }
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
  if (u.protocol !== "http:" || !loopback) {
    throw new Error(`${AZURE_DEVOPS_BASE_URL_ENV} is for tests and accepts only http://127.0.0.1, http://localhost or http://[::1].`);
  }
  return raw.replace(/\/+$/, "");
}

export function workItemUrl(baseUrl: string, org: string, project: string, type: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/${encodeURIComponent(org)}/${encodeURIComponent(project)}/_apis/wit/workitems/$${encodeURIComponent(type)}?api-version=${AZURE_DEVOPS_API_VERSION}`;
}

export function patchBody(item: Pick<PlannedWorkItem, "title" | "descriptionHtml" | "tags">): Array<{ op: "add"; path: string; value: string }> {
  return [
    { op: "add", path: "/fields/System.Title", value: item.title },
    { op: "add", path: "/fields/System.Description", value: item.descriptionHtml },
    { op: "add", path: "/fields/System.Tags", value: item.tags },
  ];
}

// ---- sender ---------------------------------------------------------------------

export interface PushOptions {
  org: string;
  project: string;
  /** Work item type, default Task. */
  type?: string;
  token: string;
  /** Default https://dev.azure.com; the CLI takes it only from azureDevOpsBaseUrl(). */
  baseUrl?: string;
  fetch?: typeof fetch;
}

export interface CreatedWorkItem {
  action_item_id: string;
  title: string;
  id: number;
  url: string | null;
}

export interface PushResult {
  created: CreatedWorkItem[];
  /** Set when a request failed; nothing after it was sent. */
  failed?: { title: string; message: string };
}

const SCOPE_SENTENCE =
  "Azure DevOps did not accept the token. Use a personal access token made for this organization with the scope Work Items: Read & write, and check that it has not expired.";

function statusMessage(status: number, detail: string): string {
  if (status === 401 || status === 403 || status === 203) return SCOPE_SENTENCE;
  if (status === 404) return "Azure DevOps answered 404: organization or project not found. Check --org and --project.";
  if (status === 400 && /work ?item ?type/i.test(detail)) return `Azure DevOps refused the work item type (HTTP 400). ${detail}`.trim();
  return `Azure DevOps answered HTTP ${status}.${detail ? ` ${detail}` : ""}`;
}

function scrub(text: string, token: string): string {
  let t = text;
  if (token) {
    t = t.split(token).join("[token]");
    const b64 = Buffer.from(`:${token}`).toString("base64");
    t = t.split(b64).join("[token]");
  }
  return t.length > 300 ? `${t.slice(0, 300)}…` : t;
}

export async function pushWorkItems(plan: PlannedWorkItem[], opts: PushOptions): Promise<PushResult> {
  const org = validateName("organization", opts.org);
  const project = validateName("project", opts.project);
  const type = validateName("work item type", opts.type ?? "Task");
  const token = opts.token ?? "";
  if (!token.trim()) throw new Error(`No token: set ${AZURE_DEVOPS_TOKEN_ENV} to a personal access token with Work Items: Read & write.`);
  const doFetch = opts.fetch ?? fetch;
  const url = workItemUrl(opts.baseUrl ?? AZURE_DEVOPS_BASE_URL, org, project, type);
  const auth = `Basic ${Buffer.from(`:${token}`).toString("base64")}`;
  const created: CreatedWorkItem[] = [];

  for (const item of plan) {
    let res: Response;
    try {
      res = await doFetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json-patch+json",
          Accept: "application/json",
          Authorization: auth,
        },
        body: JSON.stringify(patchBody(item)),
        redirect: "manual",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      return {
        created,
        failed: {
          title: item.title,
          message: scrub(`Could not reach Azure DevOps (${why}). This work item may or may not have been created: look at the board before running again.`, token),
        },
      };
    }
    let raw: string;
    try {
      raw = await res.text();
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);
      if (res.ok && res.status !== 203) {
        return {
          created,
          failed: {
            title: item.title,
            message: scrub(`Azure DevOps answered HTTP ${res.status}, but its answer could not be read (${why}). This work item may or may not have been created: look at the board before running again.`, token),
          },
        };
      }
      raw = "";
    }
    let body: { id?: unknown; message?: unknown; _links?: { html?: { href?: unknown } } } | null = null;
    try { body = raw ? JSON.parse(raw) : null; } catch { body = null; }
    if (res.status >= 300 && res.status < 400) {
      return { created, failed: { title: item.title, message: SCOPE_SENTENCE } };
    }
    if (!res.ok || res.status === 203 || !body || typeof body.id !== "number") {
      const detail = body && typeof body.message === "string" ? body.message : "";
      const status = res.ok && (!body || typeof body.id !== "number") ? 203 : res.status;
      return { created, failed: { title: item.title, message: scrub(statusMessage(status, detail), token) } };
    }
    const href = body._links?.html?.href;
    created.push({ action_item_id: item.action_item_id, title: item.title, id: body.id, url: typeof href === "string" ? href : null });
  }
  return { created };
}

// ---- words for the command line --------------------------------------------------

export function renderPlan(plan: PlannedWorkItem[]): string {
  return plan
    .map((p, i) => {
      const lines = [`${i + 1}. ${p.title}`];
      if (p.owner) lines.push(`   ${ownerLine(p.owner, p.owner_worked_out)}`);
      if (p.quoted.length) {
        lines.push("   In the words said:");
        for (const q of p.quoted) lines.push(`   [${q.at}] ${q.speaker}: ${q.text}`);
      } else {
        lines.push("   No line of the transcript is linked to this action item.");
      }
      return lines.join("\n");
    })
    .join("\n\n");
}

export const AZURE_DEVOPS_HELP = `recordist-gateway azure-devops: send a meeting's action items to Azure DevOps

Usage:
  recordist-gateway azure-devops push --meeting <id|latest> --org <organization> --project <project>
                                      [--type Task] [--all]
  recordist-gateway azure-devops push --meeting <id> --org <organization> --project <project>
                                      [--type Task] [--all] --yes

Creates one work item per open action item of the meeting. The title is the
action item. The description names the meeting and its date, the owner if
there is one, and the line of the transcript the action item came from, quoted
exactly with the speaker and the time. Each work item is tagged Recordist.

Without --yes nothing is sent: the command prints exactly what it would create,
with the meeting's title, date and id. Read it, then run it again with
--meeting <id> --yes, using the id it printed. --yes needs that id, never latest,
so what is sent is the meeting you read.

Options:
  --meeting <id|latest>  The meeting's id (latest, for the most recent one, only without --yes)
  --org <organization>   Your Azure DevOps organization, as in dev.azure.com/<organization>
  --project <project>    The project the work items go to
  --type <type>          Work item type (default Task; for example "User Story" or Bug)
  --all                  Include action items already marked done
  --yes                  Create the work items (with --meeting <id>)

The token:
  In Azure DevOps open User settings, Personal access tokens, New Token. Choose
  your organization, an expiry, Custom defined, and under Work Items tick Read &
  write and nothing else. Then set it for this command only:

    AZURE_DEVOPS_PAT=<token> recordist-gateway azure-devops push --meeting <id> ... --yes

  The token is read from AZURE_DEVOPS_PAT and sent only to dev.azure.com. The
  gateway never writes it to disk or prints it. Typed inline it stays in your
  shell's history; \`read -rs AZURE_DEVOPS_PAT; export AZURE_DEVOPS_PAT\` avoids that.

What is sent: only what the dry run shows (the titles, owners and quoted lines)
with the meeting's title and date, straight from your own devices to your own
Azure DevOps organization. Nothing goes to Recordist.
`;
