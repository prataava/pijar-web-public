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
 * Multi-label subdomains are encoded DOTTED in one segment:
 *   /pijar-api/a.b/... -> https://a.b.pijarsekolah.id/...
 *   /pijar-api/cbt2.exam/... -> https://cbt2.exam.pijarsekolah.id/...
 * (the same dotted form relayPrefixForHost / rewriteLocation /
 * rewriteTextUrls in lib/proxy.ts and the address bar in app/page.tsx
 * produce). <service> is one or more DNS labels (letters, digits, dashes
 * only, dots between labels) so the target is always <service>
 * .pijarsekolah.id — this route can never become an open proxy to
 * arbitrary hosts.
 * G-08: an explicit non-default port may ride on the service segment:
 *   /pijar-api/exam:8443/... -> https://exam.pijarsekolah.id:8443/...
 *   /pijar-api/a.b:8443/... -> https://a.b.pijarsekolah.id:8443/...
 * :443 is the https default and is dropped, so /pijar-api/exam:443/ is
 * the same relay as /pijar-api/exam/. The port is validated (1–65535);
 * anything else is refused, never resolved.
 */

/** G-11: server-side companion to the shim's __pijar_exam cookie. The
 *  shim sets __pijar_exam by JS (Max-Age 900, refreshed while an exam
 *  page stays open) but DELETES it on every non-exam page load
 *  (lib/bridge-shim.ts) — so a portal tab opened beside an exam tab
 *  wipes the exam context and a later exam reload/back to /login lands
 *  on the portal. This cookie is set by the SERVER on every exam-relay
 *  response instead: HttpOnly, so no page JS (shim included) can delete
 *  or overwrite it, and with a different name, so the shim's
 *  __pijar_exam cleanup never touches it. Middleware trusts it exactly
 *  like __pijar_exam for the /login|/logout -> exam redirect. It is
 *  refreshed by any exam-relay response (shell, assets, API polling),
 *  so it stays alive exactly while the exam is in use, and expires on
 *  its own Max-Age (900 s, same window as the shim cookie) after the
 *  exam tab stops loading — bounded cost: within that window a portal
 *  /login visit is routed to the exam relay instead of the portal.
 *  G-08 follow-up: the value carries the relay port — "1" for the
 *  default relay, "1:<port>" (e.g. "1:8443") for a ported relay, using
 *  the same portSuffix the handler already computes ("" for no port
 *  or :443) — so middleware's reload redirect returns to the SAME
 *  relay instead of dropping the port. */
function withExamContext(
  res: Response,
  isExam: boolean,
  portSuffix: string,
): Response {
  if (isExam && res.status < 500) {
    res.headers.append(
      "set-cookie",
      `__pijar_exam_srv=1${portSuffix}; Max-Age=900; Path=/; SameSite=Lax; HttpOnly`,
    );
  }
  return res;
}

async function handler(req: NextRequest, ctx: Ctx) {
  const { service, path } = await ctx.params;
  const svc = service.toLowerCase();
  // Split an optional trailing :port off the service segment.
  const portMatch = svc.match(/^(.*):(\d{1,5})$/);
  const port = portMatch ? Number(portMatch[2]) : 0;
  const bare = portMatch ? (portMatch[1] ?? "") : svc;
  if (portMatch && (port < 1 || port > 65535)) {
    return new Response(
      JSON.stringify({ success: false, message: "Service tidak diizinkan." }),
      { status: 400, headers: { "content-type": "application/json" } },
    );
  }
  const portSuffix = port && port !== 443 ? `:${port}` : "";
  const isExam = bare === "exam";
  if (bare === "pijarsekolah.id") {
    return withExamContext(
      await proxyToUpstream(req, `https://pijarsekolah.id${portSuffix}`, path ?? []),
      isExam,
      portSuffix,
    );
  }
  // Dotted multi-label services (a.b, cbt2.exam) map back to the full
  // subdomain; a service that already ends in .pijarsekolah.id is used
  // verbatim. Labels are capped at 63 chars (DNS) and the whole service
  // at 253, so over-long / malformed segments are refused, not resolved.
  if (
    bare.length > 253 ||
    !/^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(bare) ||
    bare.split(".").some((label) => label.length > 63)
  ) {
    return new Response(
      JSON.stringify({ success: false, message: "Service tidak diizinkan." }),
      { status: 400, headers: { "content-type": "application/json" } },
    );
  }
  const host = bare.endsWith(".pijarsekolah.id")
    ? bare
    : `${bare}.pijarsekolah.id`;
  return withExamContext(
    await proxyToUpstream(req, `https://${host}${portSuffix}`, path ?? []),
    isExam,
    portSuffix,
  );
}

export { handler as GET, handler as POST, handler as PUT, handler as PATCH, handler as DELETE, handler as HEAD, handler as OPTIONS };
