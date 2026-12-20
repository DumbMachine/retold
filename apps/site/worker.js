/**
 * Cloudflare serves the site's files itself, but always whole. A browser seeks in a recording by asking for a part
 * of it, and Safari will not play one it cannot ask for that way, so the recordings and the film go through here.
 * The page does too, only to send http to https. wrangler.jsonc lists the paths.
 */
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.protocol === "http:" && url.hostname !== "localhost" && url.hostname !== "127.0.0.1") {
      url.protocol = "https:";
      return Response.redirect(url.href, 301);
    }
    const asset = await env.ASSETS.fetch(request);
    if (asset.status !== 200 || request.method !== "GET" || !/^\/(audio|film)\//.test(url.pathname)) return asset;

    const headers = new Headers(asset.headers);
    headers.set("accept-ranges", "bytes");
    const asked = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get("range") ?? "");
    if (!asked || (!asked[1] && !asked[2])) return new Response(asset.body, { headers });

    const body = await asset.arrayBuffer();
    const size = body.byteLength;
    // "bytes=-500" is the last 500 bytes.
    const from = asked[1] ? Number(asked[1]) : Math.max(0, size - Number(asked[2]));
    const to = asked[1] && asked[2] ? Math.min(Number(asked[2]), size - 1) : size - 1;
    if (from > to) return new Response(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
    headers.set("content-range", `bytes ${from}-${to}/${size}`);
    headers.set("content-length", String(to - from + 1));
    return new Response(body.slice(from, to + 1), { status: 206, headers });
  },
};
