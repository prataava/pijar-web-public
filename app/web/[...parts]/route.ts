import type { NextRequest } from "next/server";
import { errorResponse, isAllowedGenericHost, proxyToGenericHost } from "@/lib/proxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ parts?: string[] }> };

/**
 * Generic relay for arbitrary public sites (the address bar's "any link"):
 *   /web/<host>/[...path] -> https://<host>/[...path]
 * e.g. /web/example.com/, /web/wikipedia.org/wiki/Jakarta,
 * /web/www.google.com/search?q=kucing
 *
 * The host is validated (no localhost / private IPs / self-loop) so this
 * route can never become an open proxy to internal services. http input is
 * upgraded to https by the proxy. See lib/proxy.ts for the size cap (10 MB)
 * and redirect re-validation.
 */
async function handler(req: NextRequest, ctx: Ctx) {
  const { parts } = await ctx.params;
  const host = (parts?.[0] ?? "").toLowerCase();
  if (!host || !isAllowedGenericHost(host, req.headers.get("host"))) {
    // P2-4: navigasi iframe mendapat halaman error yang bisa dibaca +
    // tombol muat ulang; pemanggil API tetap mendapat JSON.
    return errorResponse(req, "Host tidak diizinkan untuk dibuka lewat web ini.", 400);
  }
  return proxyToGenericHost(req, host, parts?.slice(1) ?? []);
}

export {
  handler as GET,
  handler as POST,
  handler as PUT,
  handler as PATCH,
  handler as DELETE,
  handler as HEAD,
  handler as OPTIONS,
};
