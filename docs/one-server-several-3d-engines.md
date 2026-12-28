# One MCP server for Tripo, Meshy and Hunyuan3D, with remesh, texture and rig

PicoBerry runs several 3D engines behind one MCP server and one REST API. An
agent picks the engine per call, then keeps working on the result with the
same connection and the same credit balance.

## What each operation can use

| Tool | Engines | Without a paid plan |
|---|---|---|
| `generate_3d_from_text`, `generate_3d_from_image` | Tripo, Meshy, Hunyuan3D | Two Tripo engines |
| `remesh` | PB Remesh, Tripo (triangles or quads), Meshy | PB Remesh |
| `texture` | Tripo, Meshy | Tripo |
| `animate` (rig, and optionally animate) | PB Animation, Tripo, Meshy | PB Animation, Tripo |
| `download_asset` | GLB, FBX or OBJ, with a Unity texture preset | Yes |

`list_models` returns the engines your account can use and the credit cost of
each, so the agent can compare before it spends anything. Tripo and Meshy rig
humanoid characters. PB Animation also rigs four-legged and other characters;
those are rig only for now, with no animation presets yet.

## Connect

Add `https://api.picoberry.ai/mcp` to Claude, Claude Code, Cursor, VS Code,
Codex or another MCP client and sign in. A free account works without an API
key and gets 1,000 credits a month; what it makes is public under CC BY 4.0.
A paid plan opens every engine and keeps results private. The REST API at
`https://api.picoberry.ai/v1` takes the same engine names and needs an API key,
which needs one completed purchase.

## A chain across engines

```
generate_3d_from_image(image_url=..., engine="hunyuan-3.1")   → { id: A }
wait_for_asset(asset_id=A)
remesh(asset_id=A, engine="pb-remesh", polycount=8000)         → { id: B }
texture(asset_id=B, engine="tripo-texture", prompt="weathered bronze")  → { id: C }
animate(asset_id=C, engine="tripo", preset=...)                → { id: D }
download_asset(asset_id=D, format="fbx")
```

Engine names change as vendors release models; read them from `list_models`.

## Other services with several engines

- **FlyMy.AI** has an MCP server at `https://mcp-agents.flymy.ai/mcp` and
  describes one API key for Tripo, Meshy and Hunyuan 3D models, with Meshy
  retexturing and rigging but no remeshing.
- **SandBase** has an MCP server at `https://api.sandbase.ai/v1/mcp`; its 3D
  catalog lists Tripo, Meshy, Hunyuan 3D, Rodin and others with Meshy
  remeshing and retexturing and Tripo rigging.
- **3D AI Studio** offers Hunyuan3D, Meshy and a Tripo model on a paid plan
  through its MCP server and keeps retexturing and rigging on its website.
- **Scenario** lists Tripo, Meshy, Hunyuan3D and Rodin with remeshing,
  retexturing and rigging, and its MCP server can run any model on its platform.

We read their public pages in December 2026 and haven't tested them. The full
table is at [MCP servers for 3D generation, compared](https://picoberry.ai/mcp-servers-for-3d-generation).
