import type {
  ActionItem,
  ActionItemsOptions,
  AskOptions,
  CitedAnswer,
  Health,
  ListMeetingsOptions,
  MarkerResult,
  PauseResult,
  Meeting,
  MeetingSummary,
  ProposalState,
  PromptResult,
  ProposeActionOptions,
  RecordingResult,
  RegenerateNotesOptions,
  RegenerateResult,
  SearchHit,
  StartRecordingOptions,
  Transcript,
} from "../types.js";

export type DataMode = "api" | "sqlite";

/**
 * One interface, two implementations:
 *  - `ApiClient`    → the running desktop app on 127.0.0.1:47321 (reads + actions)
 *  - `SqliteReader` → `<data>/recordist.db` opened read-only (reads only; actions throw
 *                     `AppNotRunningError`)
 *
 * `createRecordistData()` returns an `AutoData` that picks between them per call.
 */
export interface RecordistData {
  /** Which backend answered the last call (or will answer the next one). */
  readonly mode: DataMode;

  health(): Promise<Health>;

  // ---- reads --------------------------------------------------------------
  listMeetings(opts?: ListMeetingsOptions): Promise<MeetingSummary[]>;
  getMeeting(id: string): Promise<Meeting | null>;
  getTranscript(id: string): Promise<Transcript | null>;
  search(q: string, opts?: { limit?: number }): Promise<SearchHit[]>;
  getActionItems(opts?: ActionItemsOptions): Promise<ActionItem[]>;

  // ---- actions (require the running app) -----------------------------------
  regenerateNotes(opts: RegenerateNotesOptions): Promise<RegenerateResult>;
  startRecording(opts?: StartRecordingOptions): Promise<RecordingResult>;
  /** Ask Recordist to show its record card; nothing records until the person answers it there. */
  promptRecording(opts?: StartRecordingOptions): Promise<PromptResult>;
  stopRecording(): Promise<RecordingResult>;
  /** Pause the recording under way. The person resumes it in Recordist. Recordist 1.1.9 and later. */
  pauseRecording(): Promise<PauseResult>;
  addMarker(label?: string): Promise<MarkerResult>;
  /** Ask the app a question; each part of the answer carries the exact sentence it rests on. */
  askMeetings(opts: AskOptions): Promise<CitedAnswer>;
  /** Recordist Agent: suggest an action for the person to approve in the app, and ask what became of it. */
  proposeAction(opts: ProposeActionOptions): Promise<ProposalState>;
  proposalStatus(id: string): Promise<ProposalState | null>;

  close(): Promise<void> | void;
}
