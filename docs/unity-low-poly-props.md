# Textured low-poly props for a Unity game, made by an AI coding agent

This guide is for a Unity project where Claude Code, Cursor, Codex or another
MCP client makes the props itself. PicoBerry is a hosted MCP server, so the
agent signs in once and then generates, remeshes and downloads models through
tool calls.

## What you need

- A PicoBerry account. A free account works without an API key and gets
  1,000 credits a month. What you make on it is public under CC BY 4.0.
  A paid plan keeps it private and opens Meshy and Hunyuan3D.
- An MCP client. Add the server address and sign in when it opens:

```sh
claude mcp add --transport http picoberry https://api.picoberry.ai/mcp   # then sign in from /mcp
```

In Cursor, VS Code and other clients, add `https://api.picoberry.ai/mcp` as a
remote (HTTP) MCP server. To run the server on your computer instead, use
`npx -y @picoberry/mcp-server` with an API key (see the [README](../README.md)).

## The tool calls

```
list_models(category="3d")                                         → engines and credit cost
generate_3d_from_text(prompt="low-poly wooden crate, game prop")  → { id: A }
wait_for_asset(asset_id=A)
remesh(asset_id=A, polycount=3000)                                 → { id: B }
wait_for_asset(asset_id=B)
download_asset(asset_id=B, format="fbx", texture_preset="unity")   → signed URL to a .zip
```

- One of the two free Tripo engines returns textured low-poly models of about
  5,000 faces by default (our September 2026 test). `list_models` shows which
  engines your account can use and what each costs.
- `remesh` brings a model to the triangle count you name. PB Remesh works on a
  free account and takes 500 to 500,000.
- `download_asset` with `format: "fbx"` and `texture_preset: "unity"` returns a
  .zip with the FBX, its textures split for Unity URP and Built-in, and Unity
  .meta files. Unzip it into `Assets/`. Unity has no built-in GLB importer, so
  use FBX.
- Call `wait_for_asset` before `remesh`, `texture` or `animate`. If the source
  is still generating, the server answers with error 13014 and charges nothing.

## Placing the props in the scene

PicoBerry makes and exports the models. To have the same agent place them in
the open scene, connect a Unity MCP server too, such as MCP for Unity (Coplay)
or Unity-MCP. [UModeler X](https://unity.umodeler.com/use-cases/ai-agent-unity-scene-mcp)
1.4.1 or later adds PicoBerry tools to those servers, so the agent can generate
a prop, wait for it and place it without leaving Unity. Turn on
`Allow Generation From MCP` in `Preferences › UModelerX › PicoBerry` first.

## Other services

Meshy, Tripo, Sloyd and 3D AI Studio also run MCP servers for 3D generation.
[MCP servers for 3D generation, compared](https://picoberry.ai/mcp-servers-for-3d-generation)
lists each one's address, cost to start and tools. PicoBerry wrote that page,
so read it as a vendor's comparison.

Generated models are drafts. Check them in your project before you ship.
