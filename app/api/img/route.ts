// GET /api/img?u=<url-gambar-absolut>
//
// Relay gambar same-origin untuk OCR (§12b, lib/bridge-shim.ts).
//
// AKAR MASALAH (ITEM 2, Des 2026 — dibuktikan dari bundle
// public/ocr/tesseract.min.js, fungsi loadImage Tesseract.js v6):
//   - recognize(<img>) -> loadImage(img.src) -> fetch(src) CORS-mode
//     lalu arrayBuffer(); recognize(<canvas>) -> toBlob().
//   - Gambar login Pijar (logo pijar_sekolah_white.png + ilustrasi
//     Il_login_new.svg) disajikan dari CDN Aliyun OSS
//     edu-pijar-sekolah-images-public-prod.oss-ap-southeast-5.aliyuncs.com
//     TANPA header Access-Control-Allow-Origin, jadi fetch() Tesseract
//     selalu gagal CORS -> recognize() reject -> OCR 0 baris
//     ("tidak ada teks") + belasan entri console error tiap kali
//     "Terjemah halaman" ON. Jalur canvas pun gagal: drawImage gambar
//     lintas-origin menodai (taint) canvas sehingga toBlob/getImageData
//     melempar SecurityError.
// Solusi: shim mengambil byte gambar lewat route ini (same-origin,
// jadi fetch() Tesseract tidak kena CORS dan canvas tidak ternoda),
// lalu merasterisasi ke canvas bila perlu (SVG tidak bisa didekode
// mentah oleh Tesseract/leptonica — lihat __trOcrCleanImgEl dan
// __trOcrSourceFor di lib/bridge-shim.ts).
//
// PENGAMAN (bukan open proxy):
//   - Allowlist host EKSPLISIT: hanya bucket aset publik Pijar di
//     Aliyun OSS + origin Pijar sendiri. Host lain -> 403. Tambah
//     host baru ke ALLOWED_HOSTS bila aset Pijar pindah bucket.
//   - Hanya GET, hanya http/https, tanpa kredensial di URL.
//   - Redirect upstream HANYA diikuti bila tujuan akhir masih di
//     allowlist (diperiksa lewat res.url).
//   - Content-Type upstream HARUS image/* (atau
//     application/octet-stream); selain itu -> 502.
//   - Batas 5 MB (content-length dicek dulu; tanpa header, dibaca
//     streaming dengan cap) + timeout 10 dtk.
//   - Rate-limit 60 req/menit/IP (OCR: maks 20 gambar/aktivasi,
//     sekali per src berkat cache blob URL di shim).
//   - Cookie/session TIDAK diteruskan ke upstream.
//   - Respons: Cache-Control publik 1 jam (aset statis ber-URL sama
//     = byte sama) + Access-Control-Allow-Origin: * (sabuk-pengaman;
//     pemakaian normal adalah same-origin).
//
// Pola disalin dari app/api/gsearch/route.ts (struktur yang sama).
// Middleware HARUS mengecualikan /api/img (lihat middleware.ts) —
// tanpa itu middleware me-rewrite ke /pijar/portal/api/img dan route
// ini tidak pernah tercapai (jebakan yang sama seperti /api/gsearch
// dan /api/translate sebelumnya). Shim juga HARUS mengecualikan
// /api/img dari prefixRootRelative (lib/bridge-shim.ts) — tanpa itu
// fetch shim di halaman exam/generic diprefix ke relay halaman.

import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FETCH_TIMEOUT_MS = 10_000;
const MAX_BYTES = 5 * 1024 * 1024; // 5 MB — gambar halaman, bukan foto
const RATE_LIMIT_PER_MIN = 60;
const RATE_WINDOW_MS = 60_000;

// Bucket aset publik Pijar (Aliyun OSS ap-southeast-5) — sumber logo +
// ilustrasi login yang diblokir CORS — + origin Pijar sendiri.
const ALLOWED_HOSTS = new Set([
  "edu-pijar-sekolah-images-public-prod.oss-ap-southeast-5.aliyuncs.com",
  "siswa.pijarsekolah.id",
]);

const rateHits = new Map<string, number[]>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const hits = (rateHits.get(ip) ?? []).filter((t) => now - t < RATE_WINDOW_MS);
  hits.push(now);
  rateHits.set(ip, hits);
  return hits.length > RATE_LIMIT_PER_MIN;
}

function clientIp(req: NextRequest): string {
  return (
    req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    req.headers.get("x-real-ip") ||
    "unknown"
  );
}

function jsonError(message: string, status: number): NextResponse {
  return NextResponse.json(
    { status: "error", message },
    {
      status,
      headers: { "Cache-Control": "no-store" },
    },
  );
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const raw = req.nextUrl.searchParams.get("u");
  if (!raw) {
    return jsonError("Parameter u (URL gambar) wajib diisi.", 400);
  }
  if (raw.length > 2048) {
    return jsonError("URL gambar terlalu panjang.", 400);
  }

  let target: URL;
  try {
    target = new URL(raw);
  } catch {
    return jsonError("Parameter u bukan URL absolut yang valid.", 400);
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") {
    return jsonError("Hanya URL http/https yang diizinkan.", 400);
  }
  if (target.username || target.password) {
    return jsonError("URL dengan kredensial tidak diizinkan.", 400);
  }
  if (!ALLOWED_HOSTS.has(target.hostname.toLowerCase())) {
    return jsonError(
      "Host gambar tidak diizinkan oleh relay (hanya aset Pijar).",
      403,
    );
  }

  const ip = clientIp(req);
  if (rateLimited(ip)) {
    return jsonError("Terlalu banyak permintaan gambar, coba lagi sebentar.", 429);
  }

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
  let upstream: Response;
  try {
    upstream = await fetch(target.toString(), {
      signal: ctl.signal,
      // Jangan kirim cookie/session apa pun ke upstream; jangan
      // biarkan fetch mengikuti redirect ke host di luar allowlist
      // tanpa pemeriksaan (res.url dicek di bawah).
      redirect: "follow",
      headers: {
        // UA browser biasa: sebagian CDN menolak UA kosong/default
        // fetch Node (undici) dengan 403.
        "User-Agent":
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        Accept: "image/*,*/*;q=0.8",
      },
    });
  } catch {
    clearTimeout(timer);
    return jsonError("Gagal mengambil gambar dari sumbernya.", 502);
  } finally {
    clearTimeout(timer);
  }

  // Redirect final harus tetap di allowlist (fetch mengikuti redirect
  // secara otomatis; res.url adalah URL akhir).
  try {
    const finalHost = new URL(upstream.url).hostname.toLowerCase();
    if (!ALLOWED_HOSTS.has(finalHost)) {
      return jsonError("Redirect gambar keluar dari host yang diizinkan.", 502);
    }
  } catch {
    return jsonError("URL akhir gambar tidak dapat diperiksa.", 502);
  }

  if (!upstream.ok) {
    return jsonError(
      `Sumber gambar mengembalikan status ${upstream.status}.`,
      502,
    );
  }

  const contentType = upstream.headers.get("content-type") || "";
  const mime = contentType.split(";")[0].trim().toLowerCase();
  if (mime !== "application/octet-stream" && !mime.startsWith("image/")) {
    return jsonError(
      "Sumber gambar tidak mengembalikan konten gambar.",
      502,
    );
  }

  const lengthHeader = upstream.headers.get("content-length");
  if (lengthHeader) {
    const n = Number(lengthHeader);
    if (Number.isFinite(n) && n > MAX_BYTES) {
      return jsonError("Gambar melebihi batas 5 MB.", 502);
    }
  }

  // Baca dengan cap: tanpa content-length, hentikan bila melewati batas.
  let buf: Buffer;
  try {
    if (!upstream.body) {
      return jsonError("Sumber gambar tidak mengembalikan isi.", 502);
    }
    const reader = upstream.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > MAX_BYTES) {
          try {
            await reader.cancel();
          } catch {
            /* abaikan */
          }
          return jsonError("Gambar melebihi batas 5 MB.", 502);
        }
        chunks.push(value);
      }
    }
    buf = Buffer.concat(chunks);
  } catch {
    return jsonError("Gagal membaca isi gambar.", 502);
  }

  // NextResponse menerima Uint8Array sebagai BodyInit (Buffer mentah
  // ditolak tipe TS di konfigurasi ini).
  return new NextResponse(new Uint8Array(buf), {
    status: 200,
    headers: {
      "Content-Type": mime,
      "Content-Length": String(buf.byteLength),
      // Aset statis: URL sama = byte sama; cache 1 jam di browser/CDN.
      "Cache-Control": "public, max-age=3600, stale-while-revalidate=3600",
      "Access-Control-Allow-Origin": "*",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
