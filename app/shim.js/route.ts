import { BRIDGE_SHIM_MIN, BRIDGE_SHIM_MIN_HASH } from "@/lib/bridge-shim.min";

/**
 * Serves the bridge shim as an external, permanently cached file (R2).
 *
 * The proxy injects `<script src="/shim.js?v=<hash>">` as the FIRST script
 * in every proxied HTML page instead of inlining the ~57 KB shim (now
 * ~21 KB minified). A plain <script src> without defer/async is
 * parser-blocking and executes in document order, so the shim still runs
 * before the deferred SPA bundle — the anti-detect property is unchanged,
 * and the proxied HTML shrinks back to roughly its upstream size.
 *
 * The `v=<hash>` query versions the URL: the response is immutable, and a
 * shim change produces a new hash (see scripts/minify-shim.cjs), so a
 * returning browser never keeps serving a stale cached shim after an
 * update. The hash is verified against the served bytes in the perf suite.
 *
 * force-static: the response never depends on the request; it is rendered
 * once at build time.
 */
export const dynamic = "force-static";

export async function GET() {
  return new Response(BRIDGE_SHIM_MIN, {
    status: 200,
    headers: {
      "content-type": "text/javascript; charset=utf-8",
      // Versioned by ?v=<hash> (see above), so immutable is safe.
      "cache-control": "public, max-age=31536000, immutable",
      "x-content-type-options": "nosniff",
      // Served bytes must match the hash the proxy injects; the header
      // lets a smoke test assert that without re-downloading the source.
      "x-shim-hash": BRIDGE_SHIM_MIN_HASH,
    },
  });
}
