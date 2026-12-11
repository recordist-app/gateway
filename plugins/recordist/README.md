# Recordist

Recordist writes notes from your calls on-device, with no bot in the call, on Mac, Windows and Linux.
With the tools connected, this plugin lets Claude read that record: search every call, open a meeting's
notes and transcript, list the action items, and draft the follow-up from what
was said, quoting who said it and when.

## Install

In Claude Code, from the plugin directory, or with `/plugin install`.

## Connect the tools

This plugin is a skill. It contains no server and starts nothing on your device. To let Claude read the record, connect the
open-source Recordist gateway yourself, on the device where Recordist is installed. The steps are in the
gateway's own README: https://github.com/recordist-app/gateway#claude-code-plugin.

The source of the gateway is at https://github.com/recordist-app/gateway. It is an MCP server that talks to the Recordist app on
the same device, at `127.0.0.1`, and to nothing else. It needs Recordist opened there at least once:
https://recordist.app/download

## Use it

Ask, for example:

- What did I agree to in yesterday's calls?
- Draft the follow-up to my call with Dana, from what we said.
- When did we last talk about the renewal, and who raised it?

The skill `from-the-record` has Claude find the call, read it, and answer with
the speaker, the time and the words for each point.

The tools that read: `list_meetings`, `get_meeting`, `get_transcript`,
`search_meetings` and `get_action_items`. The tools that act, with Recordist
open: `regenerate_notes`, `start_recording`, `stop_recording` and `add_marker`.
When Claude starts a recording, Recordist shows its record card and nothing
records until you answer it. With Allow agents to start recordings on in
Recordist's Settings, Integrations (off by default), it starts at once.

## Data

The record stays with you. The plugin and the gateway send nothing to
Recordist and have no telemetry. What a tool returns goes to Claude to answer
you. `regenerate_notes` asks Recordist to write notes with the provider you set
in Recordist, which may be a cloud service you chose. The gateway cannot rename
or delete a meeting.

Privacy policy: https://recordist.app/privacy
Support: https://recordist.app/support
Security reports: security@recordist.app

## License

MIT, in `LICENSE`.
