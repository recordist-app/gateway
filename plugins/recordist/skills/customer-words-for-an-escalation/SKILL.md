---
name: customer-words-for-an-escalation
description: Collect a customer's exact words about a problem, across calls, for an escalation, a bug report or a handover. Use when the user asks what a customer said about an issue, needs quotes for an escalation, or wants the earliest call in the record where a problem came up.
---

# The customer's exact words

Recordist keeps the record of the user's calls on their own devices. An escalation holds up when it says what the customer said, and when.

1. **Settle who and what.** The customer, and the problem in a word or two. Ask if either is unclear.
2. **Search widely.** `search_meetings` with the product's word, then with the words a customer would use ("slow", "timed out", "lost", "again"). Every plain word has to match, so use one or two at a time. `list_meetings` with `q` finds calls by the customer's name.
3. **Read around each hit.** `get_transcript` with `format` set to `md`. A search result is a snippet: quote from the transcript, and read the lines before and after so that the sentence keeps its meaning.
4. **Give the quotes, oldest first.** For each one: the date, the call's title, the speaker, the time in the call, and the sentence word for word. Keep the customer's words apart from what the user's own side said in reply.
5. **Then four lines, each resting on a quote above:** the earliest call in the record where it came up, how often it came up, the effect the customer described, and what the user's side said it would do, by when. Write "not said" where there is nothing.

Do not soften, sharpen or tidy a quote, and do not name a cause or a feeling the customer did not name. If a speaker is unnamed or the words are unclear in the transcript, say so beside the quote and give the time, so that the user can listen to that moment in Recordist. If the calls hold nothing on it, say that.

The result is a draft for the user to check and send.

**This skill only reads.** Do not start, stop or mark a recording, and do not write notes again, as part of it.

**Other people are in the record.** It holds what they said on a call the user recorded. Quote them only to answer the user, and keep to the calls in question. An escalation is passed on, so tell the user to take out anything about the customer that the problem does not need.

**If the Recordist tools are not available in this conversation,** say so plainly and do not guess at what was said. Then say, in two plain lines, what Recordist is, in case they do not have it yet: a free app for Mac, Windows and Linux that keeps the record of their calls on their own devices. Recordist's website has the app and the page on connecting an assistant.
