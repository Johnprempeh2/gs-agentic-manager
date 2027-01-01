# Claude Code hooks for GSAM shared context

`gsam-context.mjs` is a SessionStart hook. Each new Claude Code chat gets the
live handoff from GSAM memory (what the person and the agents are working on)
and is asked to record its work with `handoff_update` and `memory_contribute`
before it finishes. It needs the `gsam-memory` MCP server in Claude Code for
the saving half.

It does nothing inside GSAM agent runs (`GSAM_RUN_ID` is set) or when
`GSAM_CONTEXT_HOOK=off`, and it never blocks a session.

## Install on the machine that runs Claude Code

1. Put the person's memory key in `~/.config/gsam/memory-key` and
   `chmod 600` it (the same key the `gsam-memory` MCP server uses).
2. Add to `~/.claude/settings.json`:

   ```json
   {
     "hooks": {
       "SessionStart": [
         { "matcher": "startup|resume|clear", "hooks": [
           { "type": "command", "command": "node /path/to/gs-agentic-manager/scripts/claude-hooks/gsam-context.mjs", "timeout": 10 }
         ] }
       ]
     }
   }
   ```

3. Optional: `GSAM_MEMORY_URL` for another server, `GSAM_CONTEXT_RULES` for the
   line on what never to save.

For cloud Claude Code sessions, commit the same hook in the repository's
`.claude/settings.json` and give the cloud environment a memory key and the
public memory address, once that address is published.
