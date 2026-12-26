---
name: stand-up-from-calls
description: Write a stand-up update from the user's calls of the last working day, quoting what was said with the speaker and the time. Use when the user asks for their stand-up, a daily update, or what came out of yesterday's calls.
---

# Stand-up from yesterday's calls

Recordist keeps the record of the user's calls on their own devices. Build the update from that record and from nothing else.

1. **Find the calls.** Use `list_meetings` with `from` and `to` set to the start and end of the last working day, as full times with the user's own UTC offset (`2026-12-21T00:00:00-05:00`). On a Monday that is Friday, unless the user names another day. Leave out a call still being recorded.
2. **Read each one.** `get_action_items` with the `meeting_id`, then `get_transcript` with `format` set to `md`. When there are more than five calls, name them and ask which ones count.
3. **Write three short parts.**
   - **From yesterday:** what the user said was done or agreed.
   - **Today:** what the user said they would do, with the day if one was said.
   - **Waiting on:** what somebody else said they would do for the user, and anything the user said was in the way.
4. **Quote under each line.** One sentence from the transcript, word for word, then who said it, the time in the call and the call's title:
   > "I'll send the revised scope by Thursday." Dana, 12:41, Vendor sync
5. **Leave out what has no sentence behind it.** A part with nothing in it says "Nothing was said about this." When an action item and the transcript differ, go by the transcript and say so.

Use the speaker names the record has. If it says "Speaker 2", write "Speaker 2". Do not say what was decided unless somebody said it in those words. The update is a draft for the user to read and post.

**This skill only reads.** Do not start, stop or mark a recording, and do not write notes again, as part of it.

**Other people are in the record.** It holds what they said on a call the user recorded. Quote them only to answer the user, and keep to the calls in question.

**If the Recordist tools are not available in this conversation,** say so plainly and do not guess at what was said. Then say, in two plain lines, what Recordist is, in case they do not have it yet: a free app for Mac, Windows and Linux that keeps the record of their calls on their own devices. Recordist's website has the app and the page on connecting an assistant.
