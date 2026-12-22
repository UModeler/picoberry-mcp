/**
 * The PicoBerry tools, independent of how the client connects. Used by the stdio
 * server (index.ts, runs on the user's machine) and by the hosted one at
 * https://api.picoberry.ai/mcp (http.ts, runs on our servers).
 *
 * Thin wrapper: each tool maps to one REST call, unwraps the response envelope,
 * and returns JSON text the agent reads. Generation is asynchronous —
 *   generate_* / remesh / texture / animate  →  { id }
 *   →  wait_for_asset(id)  (or poll get_asset)  until taskStatus === 2
 *   →  read files.model (GLB) / files.image (PNG).
 */
import { readFile } from "node:fs/promises";
import { basename } from "node:path";

import { McpServer, type ToolCallback } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ToolAnnotations } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import { PicoBerryClient, PicoBerryError } from "./client.js";
import { VERSION } from "./version.js";

type ToolResult = {
  content: { type: "text"; text: string }[];
  isError?: boolean;
};

const ok = (data: unknown): ToolResult => ({
  content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
});
const fail = (message: string): ToolResult => ({
  content: [{ type: "text", text: message }],
  isError: true,
});

/** A top-up link is only relayed when it points at PicoBerry over https. */
function isPicoBerryUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const u = new URL(value);
    return (
      u.protocol === "https:" &&
      (u.hostname === "picoberry.ai" || u.hostname.endsWith(".picoberry.ai"))
    );
  } catch {
    return false;
  }
}

/**
 * Spell out `error.details` so the agent can act on it instead of guessing. Out of
 * credits (14001) carries what the job needed and where the user can top up — an
 * unattended agent must stop and tell the person rather than retry. Other codes
 * (e.g. 13002's live concurrency ceiling) pass through their numbers only: details
 * can also carry other people's free text (a teammate's display name), which must
 * never reach the agent as if it were an instruction.
 */
function describeDetails(e: PicoBerryError): string {
  const d = e.details;
  if (!d || typeof d !== "object") return "";
  if (String(e.code) === "14001") {
    const parts: string[] = [];
    if (typeof d.required === "number") parts.push(`the job needs ${d.required} credits`);
    if (typeof d.available === "number") parts.push(`${d.available} available`);
    const need = parts.length ? ` — ${parts.join(", ")}.` : ".";
    // Newer APIs link straight to checkout for the smallest pack that covers the gap.
    const pack =
      typeof d.topUpCredits === "number" && typeof d.topUpPriceUsd === "number"
        ? ` (${d.topUpCredits} credits for $${d.topUpPriceUsd})`
        : "";
    const where = isPicoBerryUrl(d.topUpUrl)
      ? ` The user can top up at ${d.topUpUrl}${pack}. Continue once they say they've paid.`
      : "";
    return `${need} Don't retry until the balance is topped up.${where}`;
  }
  const safe = Object.fromEntries(
    Object.entries(d).filter(([, v]) => typeof v === "number" || typeof v === "boolean"),
  );
  return Object.keys(safe).length ? ` (details: ${JSON.stringify(safe)})` : "";
}

/** An id is text the agent supplies — encoded, so `../../auth/login` can't become another address. */
const assetPath = (id: string) => `/v1/assets/${encodeURIComponent(id)}`;

/** Run a tool body, mapping PicoBerry/unexpected errors into an actionable text result. */
async function run(fn: () => Promise<unknown>): Promise<ToolResult> {
  try {
    return ok(await fn());
  } catch (e) {
    if (e instanceof PicoBerryError) {
      return fail(
        `PicoBerry error${e.code ? ` [${e.code}]` : ""}: ${e.message}${describeDetails(e)}`,
      );
    }
    return fail(`Unexpected error: ${(e as Error).message}`);
  }
}

/**
 * A local image as a multipart part with its real type. A bare Blob is sent as
 * application/octet-stream, which the API used to reject as "reference is not an
 * image" — every image_path upload failed. Read the type from the file's first
 * bytes, not its extension; anything unknown stays untyped and the API decides.
 */
async function imageFile(path: string): Promise<Blob> {
  const bytes = await readFile(path);
  const head = bytes.toString("latin1", 0, 12);
  const type = head.startsWith("\x89PNG")
    ? "image/png"
    : head.startsWith("\xff\xd8\xff")
      ? "image/jpeg"
      : head.startsWith("RIFF") && head.endsWith("WEBP")
        ? "image/webp"
        : head.startsWith("GIF8")
          ? "image/gif"
          : "";
  return new Blob([bytes], { type });
}

/** Resolves after `ms`, or as soon as `signal` aborts. */
const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener("abort", done);
  });

/**
 * The longest one wait_for_asset call may block. MCP clients cut a tool call off —
 * the official SDK and Codex both default to 60 s — while a 3D generation usually
 * takes about two minutes, so a longer wait reached the agent as a failed tool.
 */
const MAX_WAIT_SECONDS = 50;

/** What a tool does to the user's account — clients decide from this when to ask first. */
const READ: ToolAnnotations = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
const CREATE: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, openWorldHint: false };
const DELETE: ToolAnnotations = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };

const ATTACHED_FILE_HINT =
  " OR `image_file` (an image the user attached in ChatGPT — ChatGPT fills it in). This " +
  "server is hosted, so it can't open files on the user's computer: if there is only a " +
  "local file, ask the user for a public image URL.";

/** ChatGPT hands an attached file to a tool as this object (`openai/fileParams`). */
const attachedFile = z.object({
  download_url: z.string().url(),
  file_id: z.string(),
  mime_type: z.string().optional(),
  file_name: z.string().optional(),
});

/**
 * Image inputs besides URLs. `image_path(s)` make THIS process read a file, so they
 * exist only where the process is the user's own: on a hosted server the same
 * argument would let anyone read our disk. The hosted server never registers them,
 * and the SDK drops arguments that aren't in the schema.
 */
function imageInputs(remote: boolean, pathHelp: string, pathsHelp?: string) {
  const local = {
    image_path: z.string().optional().describe(pathHelp),
    ...(pathsHelp
      ? { image_paths: z.array(z.string()).min(2).max(4).optional().describe(pathsHelp) }
      : {}),
  };
  const hosted = {
    image_file: attachedFile.optional().describe("filled in by ChatGPT; leave out elsewhere"),
  };
  return (remote ? hosted : local) as {
    image_path: z.ZodOptional<z.ZodString>;
    image_paths: z.ZodOptional<z.ZodArray<z.ZodString>>;
    image_file: z.ZodOptional<typeof attachedFile>;
  };
}

export interface ServerOptions {
  /** true when the process runs on our servers instead of the user's machine. */
  remote?: boolean;
}

export function createPicoBerryServer(
  client: PicoBerryClient,
  { remote = false }: ServerOptions = {},
): McpServer {
  const server = new McpServer({ name: "picoberry", title: "PicoBerry", version: VERSION });

  const tool = <Shape extends z.ZodRawShape>(
    name: string,
    title: string,
    annotations: ToolAnnotations,
    description: string,
    inputSchema: Shape,
    handler: ToolCallback<Shape>,
  ) =>
    server.registerTool(
      name,
      {
        title,
        description,
        inputSchema,
        annotations: { title, ...annotations },
        ...("image_file" in inputSchema ? { _meta: { "openai/fileParams": ["image_file"] } } : {}),
      },
      handler,
    );

  /* ------------------------------ Discovery ------------------------------ */

  tool(
    "list_models",
    "List models and prices",
    READ,
    "List available generation engines/models and their credit cost for a category. " +
      "Call this before generating instead of hardcoding engine names. Returns " +
      "[{ name, label, defaultCost, cost, textureCost, paidOnly, supportsMultiView, " +
      "supportsUltraMode, ultraCost, ... }] — use `name` as the engine/model value. " +
      "`defaultCost` is what a call with default options charges; for 3D models `cost` alone " +
      "leaves out the texture, which is on by default. Each generation result reports the " +
      "actual charge as `creditsCharged`. NOTE: the two 3D surfaces are SEPARATE " +
      "catalogs — `3d` is text-to-3D, `image-to-3d` is image-to-3D.",
    {
      category: z
        .enum([
          "3d",
          "image-to-3d",
          "image",
          "parts-board",
          "remesh",
          "texture",
          "animate",
          "uv-unwrap",
        ])
        .default("3d")
        .describe(
          "`3d` lists TEXT-to-3D engines only. Engines whose vendor takes image input " +
            "alone (e.g. meshy-7) have no text-to-3D row and appear ONLY under " +
            "`image-to-3d` — use that before generate_3d_from_image.",
        ),
    },
    async ({ category }) =>
      run(async () => (await client.request("GET", "/v1/models", { query: { category } })).data),
  );

  tool(
    "list_animation_presets",
    "List animation presets",
    READ,
    "List animation preset ids for the `animate` tool. Presets are engine-specific " +
      "(Tripo ~97 / Meshy ~675 / PB ~900) — pick one from the SAME engine family you " +
      "animate with: tripo-* → 'tripo', meshy-* → 'meshy', pb-rig-animate / pb-retarget → " +
      "'pb'. 'pb' is PB Animation's motion list as picoberry.ai shows it; each item " +
      "carries `body` (the rig the motion plays on — humanoid for every motion listed, " +
      "as four-legged motions aren't available yet). Optionally filter with a " +
      "case-insensitive substring.",
    {
      engine: z.enum(["tripo", "meshy", "pb"]).default("tripo"),
      search: z
        .string()
        .optional()
        .describe("case-insensitive filter on the preset name/category"),
    },
    async ({ engine, search }) =>
      run(async () => {
        const { data } = await client.request<Array<Record<string, unknown>>>(
          "GET",
          "/v1/animations",
          { query: { engine } },
        );
        if (!search) return data;
        const q = search.toLowerCase();
        return data.filter((p) => JSON.stringify(p).toLowerCase().includes(q));
      }),
  );

  tool(
    "get_credits",
    "Get credit balance",
    READ,
    "Get the current PicoBerry credit balance for the authenticated key.",
    {},
    async () => run(async () => (await client.request("GET", "/v1/credits")).data),
  );

  /* ----------------------------- Generation ------------------------------ */

  tool(
    "generate_image",
    "Generate image",
    CREATE,
    "Generate a 2D image from a text prompt (async). Returns an asset { id }; then call " +
      "wait_for_asset (or poll get_asset) until taskStatus=2 and read files.image (PNG URL). " +
      "Costs credits — see list_models(category='image'). Omit `model` for the default. " +
      "Up to 4 reference image URLs can guide the result (best with nano-banana). " +
      "Set `count` (1–4) for several images from one call: the top-level fields stay the " +
      "first image and `assets[]` lists every image (same batchId) — wait_for_asset on each id. " +
      "Each image is billed separately; if the balance can't cover all of them nothing is " +
      "charged. A count above the plan's image slots fails with 400 (don't retry); a busy " +
      "queue fails with 429 (retry later).",
    {
      // 4000 = the backend's pre-charge cap (createWithTextToImage); it used to
      // say 5000 here while the server rejected anything over 4000.
      prompt: z.string().max(4000),
      model: z
        .string()
        .optional()
        .describe("engine name from list_models(category='image')"),
      aspect_ratio: z
        .string()
        .regex(/^[1-9]\d?:[1-9]\d?$/, 'W:H with 1-2 digit integers, e.g. "16:9"')
        .optional()
        .describe(
          'W:H, e.g. "1:1", "16:9", "9:16", "21:9". Use a value from the model\'s ' +
            "supportedAspectRatios in list_models(category='image') — nano-banana " +
            'models reject anything else with 400 before charging credits; gpt-image-* ' +
            'buckets any ratio to its nearest of three output sizes.',
        ),
      reference_image_urls: z.array(z.string().url()).max(4).optional(),
      // 4 = the backend's MAX_IMAGES_PER_REQUEST. Only sent when set, so a call
      // without it keeps the old single-image response (no assets[]).
      count: z
        .number()
        .int()
        .min(1)
        .max(4)
        .optional()
        .describe(
          "images to make in this call, 1–4 (default 1). Needs that many free image " +
            "slots on the plan (Free 1 · Starter 3 · Pro 6 · Max 15).",
        ),
    },
    async ({ prompt, model, aspect_ratio, reference_image_urls, count }) =>
      run(
        async () =>
          (
            await client.request("POST", "/v1/images", {
              json: {
                prompt,
                ...(model ? { model } : {}),
                ...(aspect_ratio ? { aspectRatio: aspect_ratio } : {}),
                ...(reference_image_urls ? { referenceImages: reference_image_urls } : {}),
                ...(count != null ? { count } : {}),
              },
            })
          ).data,
      ),
  );

  tool(
    "generate_3d_from_text",
    "Generate 3D from text",
    CREATE,
    "Generate a game-ready 3D model (GLB) from a text prompt (async). Returns an asset " +
      "{ id }; call wait_for_asset (or poll get_asset) until taskStatus=2 and read " +
      "files.model (GLB URL). Costs credits — see list_models(category='3d'). Omit `engine` " +
      "for the default.",
    {
      prompt: z.string().max(1024).describe("≤1024 chars (Tripo engine limit)"),
      engine: z
        .string()
        .optional()
        .describe("engine name from list_models(category='3d') — the text-to-3D catalog"),
      polycount: z.number().int().positive().optional(),
      texture: z.boolean().default(true),
    },
    async ({ prompt, engine, polycount, texture }) =>
      run(
        async () =>
          (
            await client.request("POST", "/v1/models/from-text", {
              json: {
                prompt,
                ...(engine ? { engine } : {}),
                ...(polycount ? { polycount } : {}),
                texture,
              },
            })
          ).data,
      ),
  );

  tool(
    "generate_3d_from_image",
    "Generate 3D from image",
    CREATE,
    "Generate a 3D model (GLB) from one image, or from 2–4 views of the same subject " +
      "(multi-view → higher-fidelity geometry), async. Single: `image_url` (any public " +
      "http/https image, or a prior generation's files.image)" +
      (remote
        ? `${ATTACHED_FILE_HINT} Multi-view: \`image_urls\`, `
        : " OR `image_path` (a local file, uploaded directly — no hosting needed). " +
          "Multi-view: `image_urls` OR `image_paths`, ") +
      "ordered [front, left, back, right] (2–4 views). Not every engine takes multi-view — " +
      "check `supportsMultiView` from list_models(category='image-to-3d'); unsupported " +
      `engines return 400.${remote ? "" : " Local files win over URLs."} Then wait_for_asset and read ` +
      "files.model. Costs credits — see list_models(category='image-to-3d') (NOT " +
      "category='3d', which is the text-to-3D catalog and omits image-only engines).",
    {
      image_url: z.string().url().optional().describe("single hosted image URL"),
      ...imageInputs(
        remote,
        "absolute path to a single local image file (≤20MB)",
        "multi-view: 2–4 local image file paths (each ≤20MB), ordered [front, left, back, right]",
      ),
      image_urls: z
        .array(z.string().url())
        .min(2)
        .max(4)
        .optional()
        .describe("multi-view: 2–4 hosted image URLs, ordered [front, left, back, right]"),
      engine: z
        .string()
        .optional()
        .describe("engine name from list_models(category='image-to-3d')"),
      polycount: z.number().int().positive().optional(),
      texture: z.boolean().default(true),
      ultra_mode: z
        .boolean()
        .optional()
        .describe(
          "higher-fidelity geometry. Only engines whose list_models entry has " +
            "supportsUltraMode (currently meshy-7), and SINGLE image only — the vendor " +
            "scopes it to one input image. Adds that entry's ultraCost credits. " +
            "Combining it with another engine or with multi-view returns 400.",
        ),
    },
    async ({
      image_url,
      image_path,
      image_file,
      image_urls,
      image_paths,
      engine,
      polycount,
      texture,
      ultra_mode,
    }) =>
      run(async () => {
        // Resolve source images with the same precedence as the backend facade:
        // local files > hosted URLs, and multi-view arrays > single fields.
        const paths = image_paths?.length
          ? image_paths
          : image_path
            ? [image_path]
            : [];
        const single = image_url ?? image_file?.download_url;
        const urls = image_urls?.length ? image_urls : single ? [single] : [];
        if (!paths.length && !urls.length) {
          throw new PicoBerryError(
            remote
              ? "Provide image_url (single) or image_urls (2–4 views)."
              : "Provide one of: image_url / image_path (single), or image_urls / image_paths (2–4 views).",
          );
        }
        // Local files → multipart. Single uses the `image` part, multi-view `images`.
        if (paths.length) {
          const form = new FormData();
          const field = paths.length > 1 ? "images" : "image";
          for (const p of paths) {
            form.append(field, await imageFile(p), basename(p));
          }
          if (engine) form.append("engine", engine);
          if (polycount) form.append("polycount", String(polycount));
          form.append("texture", String(texture));
          if (ultra_mode) form.append("ultraMode", "true");
          return (await client.request("POST", "/v1/models/from-image", { form })).data;
        }
        // Hosted URLs → JSON. Single uses `imageUrl`, multi-view `imageUrls`.
        const json = {
          ...(urls.length > 1 ? { imageUrls: urls } : { imageUrl: urls[0] }),
          ...(engine ? { engine } : {}),
          ...(polycount ? { polycount } : {}),
          texture,
          ...(ultra_mode ? { ultraMode: true } : {}),
        };
        return (await client.request("POST", "/v1/models/from-image", { json })).data;
      }),
  );

  tool(
    "parts_board",
    "Make parts board",
    CREATE,
    'Decompose one reference image into an exploded "parts board" image (async) — the ' +
      "subject laid out as separated components on one canvas. Input: `asset_id` (an existing " +
      "IMAGE asset you own) OR `image_url` (a public http/https image)" +
      (remote
        ? ATTACHED_FILE_HINT
        : " OR `image_path` (a local file, uploaded directly).") +
      " Engine/resolution/prompt are server-fixed — no params. Returns " +
      "an asset { id }; call wait_for_asset (or poll get_asset) until taskStatus=2 and read " +
      "files.image (the board PNG). Feed that image to generate_3d_from_image for a " +
      "parts-separated mesh. Costs 80 credits — see list_models(category='parts-board'). " +
      `Precedence when several are set: ${remote ? "" : "image_path > "}asset_id > image_url.`,
    {
      asset_id: z
        .string()
        .optional()
        .describe("id of an existing IMAGE asset you own to decompose"),
      image_url: z.string().url().optional().describe("public http/https source image URL"),
      ...imageInputs(remote, "absolute path to a local image file (≤20MB), uploaded directly"),
    },
    async ({ asset_id, image_url, image_path, image_file }) =>
      run(async () => {
        const url = image_url ?? image_file?.download_url;
        if (!asset_id && !url && !image_path) {
          throw new PicoBerryError(
            remote
              ? "Provide asset_id or image_url."
              : "Provide one of: asset_id, image_url, or image_path.",
          );
        }
        // Precedence mirrors the backend facade: local file > asset_id > image_url.
        if (image_path) {
          const form = new FormData();
          form.append("image", await imageFile(image_path), basename(image_path));
          return (await client.request("POST", "/v1/images/parts-board", { form })).data;
        }
        const json = asset_id ? { assetId: asset_id } : { imageUrl: url };
        return (await client.request("POST", "/v1/images/parts-board", { json })).data;
      }),
  );

  /* --------------------------- Post-processing --------------------------- */

  tool(
    "remesh",
    "Remesh 3D model",
    CREATE,
    "Retopologize an existing 3D asset into a NEW asset (async). Costs credits — see " +
      "list_models(category='remesh') (pb-remesh is cheapest). wait_for_asset → files.model.",
    {
      asset_id: z.string(),
      engine: z.string().optional(),
      polycount: z.number().int().positive().optional(),
    },
    async ({ asset_id, engine, polycount }) =>
      run(
        async () =>
          (
            await client.request("POST", `${assetPath(asset_id)}/remesh`, {
              json: {
                ...(engine ? { engine } : {}),
                ...(polycount ? { polycount } : {}),
              },
            })
          ).data,
      ),
  );

  tool(
    "texture",
    "Texture 3D model",
    CREATE,
    "Re-texture an existing 3D asset (PBR) into a NEW asset (async). Describe the desired " +
      "look in `prompt`. Costs credits — see list_models(category='texture'). " +
      "wait_for_asset → files.model.",
    {
      asset_id: z.string(),
      prompt: z.string().optional(),
      engine: z.string().optional(),
    },
    async ({ asset_id, prompt, engine }) =>
      run(
        async () =>
          (
            await client.request("POST", `${assetPath(asset_id)}/texture`, {
              json: {
                ...(prompt ? { prompt } : {}),
                ...(engine ? { engine } : {}),
              },
            })
          ).data,
      ),
  );

  tool(
    "animate",
    "Rig and animate 3D model",
    CREATE,
    "Auto-rig an existing 3D character asset and optionally apply an animation, producing " +
      "a NEW asset (async). Engines (names + cost: list_models(category='animate')): `-rig` " +
      "rigs only, `-rig-animate` rigs and applies `preset`, `-retarget` plays `preset` on " +
      "an asset the SAME engine already rigged (pass that rigged asset's id). Tripo and " +
      "Meshy rig humanoids only. PB Animation also rigs other bodies: pb-rig (rig only, " +
      "with `body`), pb-rig-animate (a humanoid rig + one motion), pb-retarget (another " +
      "motion on a PB rig). To rig a four-legged character use engine='pb-rig', " +
      "body='quadruped' — four-legged motions aren't available yet, so a quadruped is " +
      "rig-only and a motion request on one returns 400 before charging. Pick `preset` " +
      "from list_animation_presets for the SAME engine family ('pb' for pb-*). Costs " +
      "credits. wait_for_asset → files.model.",
    {
      asset_id: z.string(),
      preset: z
        .string()
        .optional()
        .describe(
          "preset id from list_animation_presets for this engine's family. Required by " +
            "pb-rig-animate / pb-retarget, which accept only ids that " +
            "list_animation_presets(engine='pb') lists (any other id: 400 before charging); " +
            "pb-rig takes none (400).",
        ),
      engine: z.string().optional(),
      body: z
        .enum(["humanoid", "quadruped", "other"])
        .optional()
        .describe(
          "PB Animation only (engine pb-rig or pb-rig-animate): what you are rigging — " +
            "humanoid (default), quadruped (four-legged: a dog, a horse, a tiger …) or " +
            "other. quadruped and other are rig-only for now: use pb-rig. Any other engine " +
            "rejects body with 400 — Tripo/Meshy rig humanoids only, and pb-retarget keeps " +
            "the body of the rig it plays on.",
        ),
    },
    async ({ asset_id, preset, engine, body }) =>
      run(
        async () =>
          (
            await client.request("POST", `${assetPath(asset_id)}/animate`, {
              json: {
                ...(preset ? { preset } : {}),
                ...(engine ? { engine } : {}),
                ...(body ? { body } : {}),
              },
            })
          ).data,
      ),
  );

  /* ----------------------------- Asset access ---------------------------- */

  tool(
    "get_asset",
    "Get asset",
    READ,
    "Get a generation's status + result. taskStatus: 0=pending 1=processing 2=succeeded " +
      "3=failed. When succeeded, files.{model,image,thumbnail,textures} hold signed result " +
      "URLs (short TTL — download promptly). On failure, read errorDetail.",
    { asset_id: z.string() },
    async ({ asset_id }) =>
      run(async () => (await client.request("GET", assetPath(asset_id))).data),
  );

  tool(
    "wait_for_asset",
    "Wait for asset",
    READ,
    "Wait for an asset to finish, then return it (taskStatus 2 = succeeded, 3 = failed). " +
      "Use right after generate_* / remesh / texture / animate. One call waits up to " +
      `${MAX_WAIT_SECONDS} seconds; a 3D generation usually takes 1–4 minutes, so expect ` +
      "`stillGenerating: true` a few times and call this again with the same asset_id. " +
      "That is normal, not a failure — starting the generation over charges again.",
    {
      asset_id: z.string(),
      // Larger values are accepted (0.1.7 allowed 1800) but shortened, so an agent
      // that asks for a long wait gets a short one instead of an error.
      timeout_seconds: z
        .number()
        .int()
        .positive()
        .max(1800)
        .default(MAX_WAIT_SECONDS)
        .describe(`seconds to wait in this call; anything above ${MAX_WAIT_SECONDS} is shortened to it`),
      poll_interval_seconds: z.number().int().positive().max(60).default(3),
    },
    async ({ asset_id, timeout_seconds, poll_interval_seconds }, extra) =>
      run(async () => {
        const waitSeconds = Math.min(timeout_seconds, MAX_WAIT_SECONDS);
        // One signal ends the wait: our own deadline, or the client cancelling the call.
        const stop = new AbortController();
        const end = () => stop.abort();
        const timer = setTimeout(end, waitSeconds * 1000);
        extra.signal.addEventListener("abort", end);
        let last: { taskStatus?: number; progress?: number } = {};
        try {
          while (!stop.signal.aborted) {
            try {
              last = (
                await client.request<typeof last>("GET", assetPath(asset_id), {
                  signal: stop.signal,
                })
              ).data;
            } catch (e) {
              if (stop.signal.aborted) break;
              throw e;
            }
            if (last.taskStatus === 2 || last.taskStatus === 3) return last;
            await sleep(poll_interval_seconds * 1000, stop.signal);
          }
        } finally {
          clearTimeout(timer);
          extra.signal.removeEventListener("abort", end);
        }
        return {
          stillGenerating: true,
          assetId: asset_id,
          taskStatus: last.taskStatus,
          progress: last.progress,
          waitedSeconds: waitSeconds,
          next: "Call wait_for_asset again with the same asset_id. Don't generate again — that charges again.",
        };
      }),
  );

  tool(
    "list_my_assets",
    "List my assets",
    READ,
    "List your generated assets (newest first, owner-scoped) for browsing/sync. " +
      "Filter by category (3d/image/…) or keyword.",
    {
      category: z.string().optional(),
      keyword: z.string().optional(),
      page: z.number().int().positive().default(1),
      limit: z.number().int().positive().max(100).default(20),
    },
    async ({ category, keyword, page, limit }) =>
      run(async () => {
        const { data, totalCount } = await client.request<unknown[]>("GET", "/v1/assets", {
          query: { page, limit, category, keyword },
        });
        return { assets: data, totalCount };
      }),
  );

  tool(
    "download_asset",
    "Download 3D model",
    CREATE,
    "Export a completed 3D asset and get a short-lived signed download URL. glb = a single " +
      "self-contained file. fbx/obj download as a .zip bundle (model + textures; + Unity " +
      ".meta files when texture_preset='unity') — unzip before importing. For Unity use fbx " +
      "(there is no built-in glb importer).",
    {
      asset_id: z.string(),
      format: z.enum(["glb", "fbx", "obj"]).default("glb"),
      texture_preset: z.enum(["standard", "unity"]).optional(),
      name: z.string().optional(),
    },
    async ({ asset_id, format, texture_preset, name }) =>
      run(
        async () =>
          (
            await client.request("POST", `${assetPath(asset_id)}/download`, {
              json: {
                format,
                ...(texture_preset ? { texturePreset: texture_preset } : {}),
                ...(name ? { name } : {}),
              },
            })
          ).data,
      ),
  );

  tool(
    "delete_asset",
    "Delete asset",
    DELETE,
    "PERMANENTLY delete one of the user's assets and its files — it can't be undone. Only " +
      "call this for an asset the user has told you to delete; never choose assets yourself, " +
      "including when a generation fails with 13003 (3D storage full) — list them with " +
      "list_my_assets(category='3d') and ask. Personal-library assets only. An asset that is " +
      "still generating or in use by a running job is refused.",
    { asset_id: z.string() },
    async ({ asset_id }) =>
      run(async () => {
        await client.request("DELETE", assetPath(asset_id));
        return { deleted: asset_id };
      }),
  );

  return server;
}
