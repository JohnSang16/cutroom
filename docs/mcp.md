# cutroom MCP server

Thin stdio wrapper over the REST API (`server/mcp_server.py`, official `mcp` SDK). The cutroom app must be running (default `http://127.0.0.1:8787`, override with `CUTROOM_URL`).

```
claude mcp add cutroom -- uv --directory ~/dev/projects/cutroom/server run python mcp_server.py
```

Tools: `list_projects`, `get_project` (summary; `full=true` for every word), `patch_project`, `chat_note`, `render`, `render_status`, `list_export_presets`, `export`, `list_sequences`, `create_sequence`, `activate_sequence`, `undo`, `redo`, `list_references`, `study_reel`, `create_reel`, `add_clips`.

Sequence, export, undo and render-progress tools use the v2 endpoints in `docs/v2-spec.md`. `patch_project`, `chat_note`, `render` and `export` change real projects and start renders.
