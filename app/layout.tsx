import type { Metadata, Viewport } from "next";
import "./globals.css";
import { BRIDGE_SHIM_MIN_HASH } from "@/lib/bridge-shim.min";

export const metadata: Metadata = {
  title: "Pijar Sekolah",
  description:
    "Login Pijar Sekolah (SMA Spergi Cikini Jakarta) dibuka di dalam halaman lewat reverse proxy same-origin.",
};

export const viewport: Viewport = {
  themeColor: "#202124",
  width: "device-width",
  initialScale: 1,
};

/**
 * INSTANT-PAINT: geometri first-paint sebelum React sempat mengukur.
 *
 * Masalah: React baru mengukur area konten di useLayoutEffect (setelah
 * hidrasi). Sampai saat itu SSR memakai lebar stage 1280px + tinggi
 * 100% tanpa scale — di HP 360px paint pertama menampilkan frame 1280px
 * tanpa scale (tinggi iframe 751px), baru melonjak ke tinggi layout yang
 * benar (2670px) + scale 0,28125 setelah hidrasi. Di sandbox dev, hidrasi
 * butuh 15–30 dtk (chunk JS antre di belakang puluhan subresource iframe
 * lewat egress proxy yang lambat), jadi jendela itu panjang; di live pun
 * tetap ada satu paint pra-hidrasi. Skrip kecil ini (parser-blocking,
 * di <head>, tanpa dependensi) menulis variabel --ip-* di <html> SEBELUM
 * <body> di-parse, sehingga CSS di globals.css sudah memberi stage +
 * frame ukuran + scale yang benar pada paint pertama — iframe mulai
 * dimuat dengan innerHeight yang benar sejak awal (tidak ada lompatan
 * 751 -> 2670 yang bisa ditangkap situs pemantau resize). Setelah
 * hidrasi, inline style React (hasil ukur persis) mengambil alih; bila
 * estimasi toolbar di sini meleset beberapa px, koreksinya hanya
 * beberapa px, bukan ratusan. Skrip tidak menyentuh shim, cookie, atau
 * state apa pun selain 5 variabel CSS ini.
 */
const PRE_PAINT_SCRIPT = `(function(){try{var d=document.documentElement,vw=window.innerWidth||0,vh=window.innerHeight||0,dm=true;try{var s=window.sessionStorage.getItem("pijar-web-public:tabs-v1");if(s){var p=JSON.parse(s);if(p&&typeof p.desktopMode==="boolean")dm=p.desktopMode;}}catch(e){}var tb=vw<=480?49:57;var ch=vh-tb;if(ch<1)ch=1;var sc=dm&&vw>0?Math.min(1,vw/1280):1;var lw=dm?1280:390;var fh=dm&&sc>0?Math.max(1,Math.round(ch/sc)):ch;var sw=dm?Math.round(lw*sc):Math.min(vw,lw);d.style.setProperty("--ip-scale",String(sc));d.style.setProperty("--ip-frame-w",lw+"px");d.style.setProperty("--ip-frame-h",fh+"px");d.style.setProperty("--ip-stage-w",sw+"px");d.style.setProperty("--ip-stage-h",ch+"px");}catch(e){}})();`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="id">
      <head>
        <link rel="icon" href="/favicon.ico" type="image/x-icon" />
        {/* INSTANT-PAINT: hangatkan cache /shim.js (immutable, berversi hash)
            selagi shell dimuat — iframe pertama memintanya sebagai <script>
            parser-blocking di setiap HTML yang di-proxy; dari cache artinya
            boot halaman login tidak menunggu unduh shim ~22 KB. */}
        <link
          rel="preload"
          as="script"
          href={`/shim.js?v=${BRIDGE_SHIM_MIN_HASH}`}
        />
        <script dangerouslySetInnerHTML={{ __html: PRE_PAINT_SCRIPT }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
