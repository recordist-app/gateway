# Recordist

Recordist keeps the record of your calls on your own devices, on Mac, Windows and Linux. This plugin teaches Claude to
answer from that record: find the call, read its notes and transcript, list the action items, and draft the follow-up
from what was said, quoting who said it and when.

## What this plugin is

Four skills. `from-the-record` answers a question about your calls. `stand-up-from-calls` writes yesterday's calls as a
stand-up. `tickets-from-a-call` drafts tickets as a dry run, each with its line. `customer-words-for-an-escalation`
collects what a customer said about a problem, oldest first. The plugin contains no server, adds none, and starts nothing on your device. It works in a
conversation where the Recordist tools are already connected. Those tools are separate software and are not part of this
plugin. Without them, Claude says that it cannot see your calls, and says what Recordist is.

The skills read. They use `list_meetings`, `get_meeting`, `get_transcript`, `search_meetings` and `get_action_items`. The
connected tools can also start and stop a recording. The skills tell Claude not to use them for that.
The tickets skill files nothing. It gives you the drafts to paste where you track work.

## The people on your calls

The record holds what other people said, so they should know about it.

- **By default, Recordist asks before it records.** When it detects a call, it shows a card and waits for Record. Two
  settings, both off by default, skip the card: one for apps the user picks, one for assistants the user connects.
- **The user tells the others.** Nothing joins the call and the others see no sign of a recording, so telling them is the
  user's responsibility. The card, when shown, carries a reminder.
- **Some places require everyone's consent.** Tell everyone before you record, and get their consent where the law asks
  for it. Recordist's website has a guide by place, with words to use.

## Use it

Ask, for example:

- What did I agree to in yesterday's calls?
- Draft the follow-up to my call with Dana, from what we said.
- When did we last talk about the renewal, and who raised it?

## Data

Recordist keeps the record on your devices. This plugin has no telemetry. Where usage counts are on, the Recordist app
reports how often each tool was used, never what was asked or answered. What the Recordist tools return goes to Claude to
answer you, under the terms of your Claude account. That includes what other people said on the call, so ask only for
what you need.

The privacy policy, support and terms are linked from this plugin's listing.

## License

MIT.
