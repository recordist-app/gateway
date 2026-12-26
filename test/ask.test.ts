import { describe, expect, it } from "vitest";

import type { RecordistData } from "../src/data/types.js";
import { AppNotRunningError } from "../src/data/errors.js";
import { SqliteReader } from "../src/data/sqlite.js";
import { askMeetings, proposeAction, runTool, TOOL_NAMES } from "../src/tools.js";
import type { AskOptions, CitedAnswer } from "../src/types.js";
import { createFixtureDb } from "./helpers/db.js";

const sentence = "The board wants the pricing options by the 4th.";
const read = [{ id: "m1", title: "Steering call", started_at: Date.UTC(2026, 10, 12, 15) }];
const cite = { meeting_id: "m1", title: "Steering call", started_at: read[0]!.started_at, segment_id: 11, at_ms: 72_000, speaker: "Ana", sentence };
const found: CitedAnswer = { found: true, text: "x", left_out: 0, read, claims: [
  { text: "Ana said the board wants pricing options.", quote_only: false, citations: [cite] },
  { text: `Ana: “${sentence}”`, quote_only: true, citations: [cite] },
] };

function fake(answer: CitedAnswer) {
  const sent: AskOptions[] = [];
  return { sent, data: { mode: "api", async askMeetings(o: AskOptions) { sent.push(o); return answer; } } as unknown as RecordistData };
}

describe("ask_meetings", () => {
  it("gives the assistant each sentence with who said it, the call and the time, in the text and in the data", async () => {
    const { data, sent } = fake(found);
    const r = await runTool(data, "ask_meetings", { question: "When?", meeting_ids: ["m1"] });
    expect(sent).toEqual([{ question: "When?", meeting_ids: ["m1"], limit: undefined }]);
    expect(r.text).toContain(`- Ana said the board wants pricing options.\n  - “${sentence}” Ana, Steering call (\`m1\`), at `);
    expect(r.text).toContain(`\n- “${sentence}” Ana`);
    expect(r.text).toContain("Calls read: Steering call");
    expect((r.data as unknown as CitedAnswer).claims[0]!.citations[0]).toEqual(cite);
  });

  it("says so and cites nothing when nothing said answers", async () => {
    const { data } = fake({ found: false, text: "Nothing was found about that in these calls.", claims: [], left_out: 2, read });
    const r = await runTool(data, "ask_meetings", { question: "Who?" });
    expect(r.text).toMatch(/^Nothing was found about that in these calls\./);
    expect(r.text).not.toContain("“");
    expect(r.data).toMatchObject({ found: false, claims: [] });
  });

  it("with a small model on the device it gives the closest lines, marked so, and no answer in words", async () => {
    const line = (segment_id: number, at_ms: number, speaker: string | null, sentence: string) => ({ ...cite, segment_id, at_ms, speaker, sentence });
    const { data } = fake({ found: true, closest: true, text: "The closest lines in these calls:", left_out: 0, read, claims: [
      { text: "x", quote_only: true, citations: [line(10, 60_000, "You", "When do they want it?"), line(11, 72_000, "Ana", sentence)] },
      { text: "x", quote_only: true, citations: [line(20, 605_000, null, "The fourth is a Friday.")] },
    ] });
    const r = await runTool(data, "ask_meetings", { question: "When?" });
    expect(r.text).toMatch(/^The closest lines in these calls:\n- Steering call \(`m1`\), at 00:01:00\n  - You: “When do they want it\?”\n  - Ana: “The board wants the pricing options by the 4th\.”\n- Steering call \(`m1`\), at 00:10:05\n  - “The fourth is a Friday\.”\n\nCalls read: Steering call/);
    expect(r.data).toMatchObject({ found: true, closest: true });
    expect(askMeetings.description).toMatch(/With a small model on the device the answer is the closest lines in those calls, marked `closest: true`, and not an answer in words/);
    expect(askMeetings.description.length).toBeLessThanOrEqual(1024);
  });

  it("needs the app, reads only, and takes at most eight calls", async () => {
    expect(TOOL_NAMES).toContain("ask_meetings");
    expect(askMeetings.readOnly).toBe(true);
    expect(askMeetings.description).toMatch(/may be a cloud service/);
    await expect(runTool(fake(found).data, "ask_meetings", { question: "" })).rejects.toThrow();
    await expect(runTool(fake(found).data, "ask_meetings", { question: "x", meeting_ids: Array(9).fill("m") })).rejects.toThrow();
    const fx = createFixtureDb();
    const r = new SqliteReader({ dbPath: fx.dbPath });
    await expect(r.askMeetings()).rejects.toBeInstanceOf(AppNotRunningError);
    r.close(); fx.cleanup();
  });

  it("propose_action takes docx", () => {
    expect(proposeAction.inputShape.format.parse("docx")).toBe("docx");
  });
});
