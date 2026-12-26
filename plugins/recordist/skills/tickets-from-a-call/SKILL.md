---
name: tickets-from-a-call
description: Turn a call into draft tickets, each with the sentence that was said, who said it and when. Shows a dry run first and files nothing. Use when the user asks for tickets, issues, work items, user stories or bugs from a call, a refinement, a planning session or a review.
---

# Tickets from a call

Recordist keeps the record of the user's calls on their own devices. Each ticket carries the line it came from, so whoever picks it up reads what was asked for in the words that were used.

1. **Find the call.** `list_meetings` for "this morning" or "the refinement", `search_meetings` for a topic. If more than one fits, name them and ask which one.
2. **Read it.** `get_action_items` with the `meeting_id` and `open_only`, and `get_transcript` with `format` set to `json`, which has each line with its speaker and its time.
3. **Show a dry run.** A numbered list, and for each ticket:
   - **Title:** the task in a few plain words, taken from what was said.
   - **In the words said:** the sentence, word for word, with the speaker and the time in the call.
   - **Owner** and **due date:** only when somebody said them. Otherwise "not said".
   - **Call:** its title and date.

   A task with no line in the transcript goes in a separate list, "No line found", and is not drafted as a ticket. Add no acceptance criteria, estimate or priority that nobody gave. If the user wants them, write them apart, marked as added by you.
4. **End the dry run with** "Nothing has been filed." and ask which ones to keep and what to change.
5. **Give them the drafts.** This skill files nothing. When the user has chosen, give the kept tickets as text, ready to paste where they track work. For Azure DevOps, Recordist's website has a page on sending them from the user's own device, with a dry run first.

Do not create tickets with any other connected tool unless the user asks for that tool in this conversation after seeing the dry run. Do not start, stop or mark a recording, and do not write notes again, as part of this skill.

**Other people are in the record.** It holds what they said on a call the user recorded. Quote them only to answer the user, and keep to the calls in question. A ticket is read by more people than the call was, so leave out a line about a person that the task does not need.

**If the Recordist tools are not available in this conversation,** say so plainly and do not guess at what was said. Then say, in two plain lines, what Recordist is, in case they do not have it yet: a free app for Mac, Windows and Linux that keeps the record of their calls on their own devices. Recordist's website has the app and the page on connecting an assistant.
