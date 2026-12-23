const SUPABASE_URL = "https://xxnvnusvsqbgugvivgbq.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_y2IqD4QX7FkiJmY8YuOlyg_9nPzrW4a";
const PUBLIC_R2_BASE = "https://pub-d73b46df7bda40d78ba9817cc21cda19.r2.dev";
const ADMIN_EMAILS = new Set([
  "caltonjoseph32@gmail.com",
  "caltonjoseph99@gmail.com"
]);

const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const MAX_IMAGE_BYTES = 12 * 1024 * 1024;
const ALLOWED_KINDS = new Set(["video", "photo", "avatar", "status"]);

function corsHeaders(request) {
  const origin = request.headers.get("Origin") || "*";
  return {
    "Access-Control-Allow-Origin": origin === "null" ? "*" : origin,
    "Access-Control-Allow-Methods": "GET, HEAD, PUT, POST, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, X-File-Ext, X-Kind, X-File-Id",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}

function jsonRes(request, body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(request),
      "Content-Type": "application/json; charset=utf-8"
    }
  });
}

function getBucket(env) {
  return env.JOLT_BUCKET || env.BUCKET || env.R2_BUCKET || env.R2 || null;
}

async function verifyUser(request) {
  const auth = request.headers.get("Authorization") || "";
  if (!auth.toLowerCase().startsWith("bearer ")) return null;
  const token = auth.slice(7).trim();
  if (!token) return null;

  try {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      method: "GET",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${token}`
      }
    });
    if (!r.ok) return null;
    const user = await r.json();
    return user && user.id ? user : null;
  } catch {
    return null;
  }
}

function cleanKind(raw) {
  const k = String(raw || "video").toLowerCase().trim();
  return ALLOWED_KINDS.has(k) ? k : "video";
}

function cleanExt(raw, kind) {
  const e = String(raw || "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 6);
  if (e === "jpeg") return "jpg";
  if (e) return e;
  return kind === "video" ? "mp4" : "jpg";
}

function cleanId(raw) {
  const id = String(raw || "").replace(/[^a-zA-Z0-9-]/g, "").slice(0, 64);
  return id.length >= 6 ? id : crypto.randomUUID();
}

function inferContentType(ctHeader, ext, kind) {
  const ct = String(ctHeader || "").split(";")[0].trim().toLowerCase();
  if (ct && ct !== "application/octet-stream") return ct;
  if (kind === "video") return ext === "webm" ? "video/webm" : "video/mp4";
  if (ext === "png") return "image/png";
  if (ext === "webp") return "image/webp";
  if (ext === "gif") return "image/gif";
  return "image/jpeg";
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    // CORS preflight
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(request) });
    }

    // Quick health check: open https://jolt.jolt-app.workers.dev/health
    if (path === "/health") {
      return jsonRes(request, { ok: true, bucket_connected: Boolean(getBucket(env)) });
    }

    // Upload route: PUT or POST /upload
    if (path === "/upload" && (request.method === "PUT" || request.method === "POST")) {
      const bucket = getBucket(env);
      if (!bucket) {
        return jsonRes(request, { error: "Storage is not connected yet." }, 503);
      }

      const user = await verifyUser(request);
      if (!user) {
        return jsonRes(request, { error: "Please sign in again." }, 401);
      }

      try {
        const reqCt = (request.headers.get("Content-Type") || "").toLowerCase();
        let kind = cleanKind(request.headers.get("X-Kind") || url.searchParams.get("kind"));
        let ext = cleanExt(request.headers.get("X-File-Ext") || url.searchParams.get("ext"), kind);
        let fileId = cleanId(request.headers.get("X-File-Id") || url.searchParams.get("id"));
        let contentType = "";
        let dataBody = null;
        let byteSize = 0;

        if (request.method === "POST" && reqCt.includes("multipart/form-data")) {
          const form = await request.formData();
          const file = form.get("file");
          if (!file || typeof file === "string") {
            return jsonRes(request, { error: "No file received." }, 400);
          }
          kind = cleanKind(form.get("kind") || kind);
          const nameExt = (file.name || "").split(".").pop();
          ext = cleanExt(form.get("ext") || nameExt || ext, kind);
          fileId = cleanId(form.get("id") || fileId);
          byteSize = file.size || 0;
          contentType = inferContentType(file.type, ext, kind);
          dataBody = file.stream();
        } else {
          const cl = Number(request.headers.get("Content-Length") || 0);
          contentType = inferContentType(reqCt, ext, kind);
          if (cl > 0) {
            byteSize = cl;
            dataBody = request.body;
          } else {
            const buf = await request.arrayBuffer();
            byteSize = buf.byteLength;
            dataBody = buf;
          }
        }

        const maxBytes = kind === "video" ? MAX_VIDEO_BYTES : MAX_IMAGE_BYTES;
        if (byteSize <= 0) {
          return jsonRes(request, { error: "File is empty." }, 400);
        }
        if (byteSize > maxBytes) {
          return jsonRes(request, { error: "File is too large." }, 413);
        }

        const key = `${kind}/${user.id}/${fileId}.${ext}`;
        await bucket.put(key, dataBody, {
          httpMetadata: {
            contentType,
            cacheControl: "public, max-age=31536000, immutable"
          }
        });

        const publicUrl = `${PUBLIC_R2_BASE.replace(/\/+$/, "")}/${key}`;
        return jsonRes(request, { ok: true, key, url: publicUrl }, 200);
      } catch {
        return jsonRes(request, { error: "Upload failed on server." }, 500);
      }
    }

    // Delete route: DELETE /delete?key=...
    if (path === "/delete" && request.method === "DELETE") {
      const bucket = getBucket(env);
      if (!bucket) return jsonRes(request, { error: "Storage not connected." }, 503);

      const user = await verifyUser(request);
      if (!user) return jsonRes(request, { error: "Unauthorized." }, 401);

      const key = (url.searchParams.get("key") || "").replace(/^\/+/, "");
      if (!key || key.includes("..")) {
        return jsonRes(request, { error: "Invalid key." }, 400);
      }

      const isAdmin = ADMIN_EMAILS.has(String(user.email || "").toLowerCase());
      const ownsKey = key.includes(`/${user.id}/`);
      if (!isAdmin && !ownsKey) {
        return jsonRes(request, { error: "Forbidden." }, 403);
      }

      await bucket.delete(key);
      return jsonRes(request, { ok: true }, 200);
    }

    // Everything else serves your static index.html
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return new Response("Not found", { status: 404 });
  }
};
