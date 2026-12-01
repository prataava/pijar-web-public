import type { NextRequest } from "next/server";
import { proxyToUpstream } from "@/lib/proxy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ service: string; path?: string[] }> };

/**
 * Generic relay for every *.pijarsekolah.id API host:
 *   /pijar-api/<service>/[...path] -> https://<service>.pijarsekolah.id/[...path]
 * e.g. /pijar-api/teacher-api/exam/v1/list, /pijar-api/exam/... (CBT SPA),
 * /pijar-api/activation-api/activation/v2/portal.
 * The bare marketing domain is also served here:
 *   /pijar-api/pijarsekolah.id/... -> https://pijarsekolah.id/...
 *
 * <service> is a single DNS label (letters, digits, dashes only) so the
 * target is always <service>.pijarsekolah.id — this route can never become
 * an open proxy to arbitrary hosts.
 */
async function handler(req: NextRequest, ctx: Ctx) {
  const { service, path } = await ctx.params;
  const svc = service.toLowerCase();
  if (svc === "pijarsekolah.id") {
    return proxyToUpstream(req, "https://pijarsekolah.id", path ?? []);
  }
  if (!/^[a-z0-9-]+$/.test(svc)) {
    return new Response(
      JSON.stringify({ success: false, message: "Service tidak diizinkan." }),
      { status: 400, headers: { "content-type": "application/json" } },
    );
  }
  return proxyToUpstream(req, `https://${svc}.pijarsekolah.id`, path ?? []);
}

export { handler as GET, handler as POST, handler as PUT, handler as PATCH, handler as DELETE, handler as HEAD, handler as OPTIONS };
