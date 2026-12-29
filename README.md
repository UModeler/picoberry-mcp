<p align="center">
  <img src=".github/logo.png" alt="PicoBerry" width="96" height="96">
</p>

<h1 align="center">PicoBerry MCP Server</h1>

One MCP server to generate 3D models with Tripo, Meshy and Hunyuan3D, then
remesh, texture, rig and animate them. It works with Claude, Claude Code,
Cursor, VS Code and other MCP clients.

| Task | Engines | Without a paid plan |
|---|---|---|
| Text or image to 3D | Tripo, Meshy, Hunyuan3D | Two Tripo engines |
| Images | Nano Banana, GPT Image, Grok Imagine | One Nano Banana, one GPT Image |
| Remesh | PB Remesh, Tripo, Meshy | PB Remesh |
| New texture | Tripo, Meshy | Tripo |
| Rig and animate | PB Animation, Tripo, Meshy | PB Animation, Tripo |

Connecting is free, and a free account that signs in can generate right away with
1,000 credits a month. A paid plan opens every engine. Without one, what you make
is public under CC BY 4.0. See [pricing](https://picoberry.ai/pricing) for plans
and credit packs, and call `list_models` for the current engines and their cost.

**Low-poly props for a Unity game.** A free account can do this end to end: one of the
two free Tripo engines returns textured low-poly models (about 5,000 faces by default),
`remesh` brings a model to the triangle count you name, and `download_asset` with
`format: "fbx"` and `texture_preset: "unity"` returns a .zip with the FBX, its textures
and Unity .meta files. Comparing other 3D MCP servers? See
[MCP servers for 3D generation, compared](https://picoberry.ai/mcp-servers-for-3d-generation).

Guides: [Textured low-poly props for a Unity game](https://github.com/UModeler/picoberry-mcp/blob/main/docs/unity-low-poly-props.md) ·
[One MCP server for Tripo, Meshy and Hunyuan3D, with remesh, texture and rig](https://github.com/UModeler/picoberry-mcp/blob/main/docs/one-server-several-3d-engines.md)

Agent skills for Claude Code and Codex that drive these tools: [UModeler/picoberry-skills](https://github.com/UModeler/picoberry-skills).

Generated models are drafts. Check them in your project before you ship.

📖 **Full reference:** [API + MCP docs](https://api.picoberry.ai/docs/mcp) · [PicoBerry API](https://api.picoberry.ai/docs)

> **There's no separate subscription for the MCP or the API.** Generation spends
> the same prepaid PicoBerry credits as the web app, per engine, at rates you can
> read with `list_models` before you spend anything. (Signing in works on a free
> account; an API key needs a completed purchase — see [Get an API key](#get-an-api-key).)

## Connect by signing in

The quickest way — no install and no API key. Add this address to your app as a custom
connector / remote MCP server, then sign in to PicoBerry when it opens:

```
https://api.picoberry.ai/mcp
```

Works in Claude (web, desktop, mobile), ChatGPT, Cursor, VS Code, and Claude Code:

```sh
claude mcp add --transport http picoberry https://api.picoberry.ai/mcp   # then sign in from /mcp
```

Set a daily credit limit for the app, or disconnect it, on the
[API Keys](https://picoberry.ai/dashboard/api-keys) page. The hosted server can't read
files on your computer — pass image URLs (or attach the image in ChatGPT), or use the
npm version below, which takes local file paths.

## Run it on your computer

No install needed — run it with `npx`:

```jsonc
// Claude Code:  .mcp.json   ·   Claude Desktop:  claude_desktop_config.json
{
  "mcpServers": {
    "picoberry": {
      "command": "npx",
      "args": ["-y", "@picoberry/mcp-server"],
      "env": {
        "PICOBERRY_API_KEY": "pb_live_xxxxxxxxxxxxxxxx"
      }
    }
  }
}
```

Cursor uses the same shape in `~/.cursor/mcp.json`.

### Get an API key

Sign in at <https://picoberry.ai>, open the **[API Keys](https://picoberry.ai/dashboard/api-keys)**
tab in your dashboard, and hit **Create key**. The key is shown once — copy it
immediately and treat it like a password.

API access needs a completed purchase: a subscription **or a one-off credit
pack**. A purchase entitles you permanently — you don't need a *current*
subscription. (An active paid subscription works too, of course.)

### Environment variables

| Var | Required | Default | Notes |
|-----|----------|---------|-------|
| `PICOBERRY_API_KEY` | ✅ | — | `pb_live_...` |
| `PICOBERRY_API_BASE` | — | `https://api.picoberry.ai` | leave unset unless you were given a different host |

## Tools

| Tool | What it does |
|------|--------------|
| `list_models` | Engines + credit cost (`defaultCost`, texture included) for a category (`3d` / `image` / `parts-board` / `remesh` / `texture` / `animate`). Call before generating — don't hardcode engines. |
| `list_animation_presets` | Animation preset ids, per engine family (`tripo` / `meshy` / `pb`), with optional substring filter. `pb` is PB Animation's motion list; each item carries `body`. |
| `get_credits` | Current credit balance. |
| `generate_image` | Text → image (+ optional reference image URLs). `count` (1–4) makes several images in one call → `assets[]`, wait on each id. |
| `generate_3d_from_text` | Text → 3D model (GLB). |
| `generate_3d_from_image` | Image → 3D model. Single: `image_url` or local `image_path`. Multi-view (2–4 views, higher fidelity): `image_urls` or `image_paths`, ordered [front, left, back, right] — tripo\*/meshy-7/hunyuan-3.x only. |
| `parts_board` | Decompose one image into an exploded parts-board image (server-fixed engine). Input `asset_id`, `image_url`, or local `image_path`; feed the result to `generate_3d_from_image` for a parts-separated mesh. |
| `remesh` | Retopologize an existing 3D asset → new asset. |
| `texture` | Re-texture (PBR) an existing 3D asset → new asset. |
| `animate` | Auto-rig (+ optionally animate) an existing 3D asset → new asset. Tripo/Meshy rig humanoids; PB Animation (`pb-rig` + `body`: `humanoid` / `quadruped` / `other`) also rigs four-legged and other characters — quadrupeds are rig-only for now. |
| `get_asset` | Status + result URLs for one asset. |
| `wait_for_asset` | Wait for an asset to finish, then return it. One call waits up to 50 s; if it returns `stillGenerating: true`, call it again with the same id. |
| `list_my_assets` | Browse your generated assets. |
| `download_asset` | Export a completed 3D asset (`glb` / `fbx` / `obj`) → signed URL. |
| `delete_asset` | **Permanently** delete one of your assets. Marked destructive, so clients can ask before running it. |

## How generation works

Generation is **asynchronous**:

1. `generate_3d_from_text({ prompt })` → returns an asset `{ id }`.
2. `wait_for_asset({ asset_id: id })` → waits for `taskStatus === 2` (succeeded). A 3D
   model usually takes 1–4 minutes, and many MCP clients cut a tool call off at 60 s, so
   each call returns within 50 s — repeat it while it says `stillGenerating`.
3. Read the result URL from `files.model` (GLB) or `files.image` (PNG).

`taskStatus`: `0` pending · `1` processing · `2` succeeded · `3` failed. Result
URLs are signed and short-lived — download promptly. Errors come back with an
actionable message (e.g. an unknown engine returns the list of valid names).

## Example (in an agent)

> "Make a low-poly treasure chest, retopo it to 3k tris, and give me a Unity FBX."

```
list_models(category="3d")                         → pick an engine
generate_3d_from_text(prompt="low-poly treasure chest")  → { id: A }
wait_for_asset(asset_id=A)                          → taskStatus 2
remesh(asset_id=A, polycount=3000)                  → { id: B }
wait_for_asset(asset_id=B)
download_asset(asset_id=B, format="fbx", texture_preset="unity")  → signed URL
```

## PicoBerry, Meshy MCP or Tripo MCP?

Meshy and Tripo host their own MCP servers. If you only need that vendor's engine, use
the vendor's server. Use PicoBerry to reach several engines through one connection.

| | PicoBerry | Meshy MCP | Tripo Studio MCP |
|---|---|---|---|
| Engines | Tripo, Meshy, Hunyuan3D | Meshy | Tripo |
| Hosted address | `https://api.picoberry.ai/mcp` | `https://mcp.meshy.ai/mcp` | `https://msapi.tripo3d.ai/mcp` |
| How you connect | Sign in, or an API key | Sign in, or an API key | Sign in |
| Needed to start | A free account (two Tripo engines) | A Meshy account; its docs and product page differ on whether the free plan is enough | A Tripo Studio account |
| Remesh, retexture, rig, animate | Yes | Yes | Yes |
| Split into parts, unwrap UVs | No | Not on the hosted server | Yes, on paid plans |

Read from each vendor's public pages on December 22, 2026. For Rodin, 3D AI Studio and
Sloyd, and for what each API costs, see
[3D MCP servers compared](https://picoberry.ai/mcp-servers-for-3d-generation).

## Use it alongside Blender MCP

Run this next to [`blender-mcp`](https://github.com/ahujasid/blender-mcp) and the
agent can generate with PicoBerry, then import into Blender in one flow:

```jsonc
{
  "mcpServers": {
    "picoberry": { "command": "npx", "args": ["-y", "@picoberry/mcp-server"], "env": { "PICOBERRY_API_KEY": "pb_live_..." } },
    "blender":   { "command": "uvx", "args": ["blender-mcp"] }
  }
}
```

## Develop

```bash
npm install
npm run build      # tsc → dist/
PICOBERRY_API_KEY=pb_live_... npm start
```

## Release

Run **Actions → Publish → Run workflow** (or push a `v*` tag). It publishes to
npm and then to the official MCP registry, in that order — the registry
validates by fetching the package's npm metadata and matching its `mcpName`
against `server.json`'s `name`, so npm has to land first. A guard step checks
every invariant (name/version agreement, namespace casing, version not already
on npm) *before* anything is published, because npm versions are immutable and a
failed half-publish burns the number.

Bump `version` in **both** `package.json` and `server.json` (`version` and
`packages[0].version`) — the guard fails the run if they disagree.

**One-time setup — no secrets.** Both publishes authenticate over the workflow's
GitHub OIDC token (`id-token: write`). There is nothing to store or rotate.

The only step is telling npm to trust this workflow. On npmjs.com go to
**@picoberry/mcp-server → Settings → Trusted publishing → GitHub Actions** and
enter:

| Field | Value |
|-------|-------|
| Organization or user | `UModeler` |
| Repository | `picoberry-mcp` |
| Workflow filename | `publish.yml` |
| Environment name | *(leave empty)* |
| Allowed actions | `npm publish` |

The workflow filename must match exactly — it is part of what npm verifies.

The MCP registry needs no setup at all: `mcp-publisher` exchanges the Actions
OIDC token, and the registry grants `io.github.<repository_owner>/*` from the
token's `repository_owner` claim. That covers `io.github.UModeler/picoberry-mcp`
and avoids the interactive browser login (which additionally requires org Owner).

> Trusted Publishing needs **npm >= 11.5.1**, so the workflow runs on **Node 24**
> (npm 11.x). Node 22 still bundles npm 10.9 and would fail — the `node-version`
> pin is load-bearing. A guard step fails the run early if the runner ever ships
> an older npm.

> The namespace is compared **byte-exactly** — `io.github.UModeler/...`, matching
> the GitHub org's login. A lowercased `io.github.umodeler/...` is rejected 403.

**After publishing**, claim the [Glama listing](https://glama.ai/mcp/servers/UModeler/picoberry-mcp)
— unclaimed servers get limited discoverability, and `awesome-mcp-servers` gates
its PRs on a Glama badge in CI.

## License

MIT
