/**
 * Peta prefetch API portal Pijar — menu -> endpoint GET yang aman di-prefetch.
 *
 * Sumber bukti (bundle portal Pijar 1.23.3, `research/main.1.23.3.js`
 * dibaca read-only dari tree utama + `PIJAR-RESEARCH.md`):
 * - Peta endpoint `Bg` modul 71037: key -> host upstream + path.
 * - Metode HTTP tiap key: call-site `Ay.get/post/put/delete(Bg.<key>)`
 *   di bundle utama (78 pasang method/key terpetakan). Key yang TIDAK
 *   punya call-site di bundle utama TIDAK masuk peta ini (lihat
 *   `PENDING_VERIFICATION` di bawah) — kecuali yang riset sebut
 *   eksplisit sebagai panggilan beranda, yang ditandai `inferred`.
 * - Rute menu + komponen: konfigurasi rute di bundle utama
 *   (`/beranda`, `/rumah-belajar`, `/tugas`, `/nilai`, `/jadwal`,
 *   `/kelas-virtual`, `/latihan-soal`, `/absensi`, `/pengumuman`,
 *   `/transaksi`, `/makan-siang`, `/obrolan`).
 *
 * Aturan yang dipakai:
 * - HANYA GET yang masuk peta. POST/PUT/DELETE tidak pernah di-prefetch
 *   (lihat `NEVER_PREFETCH`).
 * - TIDAK ADA endpoint ujian/timer (`exam.pijarsekolah.id` SPA,
 *   `/cbt/...` detail, status ujian) dan TIDAK ADA endpoint yang
 *   butuh id item (`/detail-...`, `/my-bill/:id`, `get-url/:id`).
 * - TIDAK ADA `/admin/v1/*`: di bundle 1.23.3 URL-nya dibangun dari
 *   `r + "/admin/..."` dengan `r` = objek host, sehingga hasilnya
 *   `"[object Object]/admin/..."` — rusak di sisi Pijar, bukan di sini.
 * - TTL = berapa lama respons boleh dipakai tanpa revalidasi. Prefetch
 *   HANYA menghemat round-trip (dipindah ke waktu idle); data tetap
 *   harus di-revalidate saat menu diklik bila sudah lewat TTL.
 * - Semua URL di sini adalah RELAY same-origin (`/pijar/...` atau
 *   `/pijar-api/...`, lihat `lib/proxy.ts` `HOST_RELAYS`), BUKAN host
 *   upstream langsung — SPA di dalam iframe memanggil relay ini.
 *
 * Estimasi hemat (PERF-BASELINE.md, 1 Des 2026): satu request upstream
 * lewat proxy ~350-580 ms (log server `fetch=`), TTFB langsung ke
 * upstream 1,4-1,7 dtk. Menu memanggil 1-4 endpoint; SPA memanggilnya
 * paralel, jadi hemat per klik menu kira-kira sebesar SATU round-trip
 * terlambat (~0,4-0,6 dtk via proxy) sampai ~1,5 dtk bila upstream
 * sedang lambat. Angka pasca-login BELUM terukur (butuh login sungguhan)
 * — ukur ulang live sebelum mengklaim angka pasti.
 */

/** Seberapa kuat bukti untuk satu endpoint di peta ini. */
export type PrefetchConfidence =
  /** Call-site `Ay.get(Bg.<key>)` ditemukan di bundle utama. */
  | "confirmed"
  /** Key ada di peta endpoint + riset menyebutnya dipakai halaman ini,
   *  tapi call-site-nya tidak ada di bundle utama (kemungkinan di chunk
   *  lazy yang tidak tersimpan di research/). Aman secara metode (GET),
   *  tapi verifikasi live tetap disarankan sebelum mengandalkan. */
  | "inferred";

export type MenuId =
  | "beranda"
  | "konten-belajar"
  | "tugas"
  | "kelas-virtual"
  | "latihan-soal"
  | "nilai"
  | "jadwal"
  | "presensi"
  | "pengumuman"
  | "pembayaran"
  | "obrolan"
  | "makan-siang";

export interface PrefetchEndpoint {
  /** Key di peta endpoint bundle (`Bg.<key>`). */
  key: string;
  /** Nama yang tampil di laporan/debug. */
  label: string;
  /** Path relay same-origin (tanpa query), mis. `/pijar-api/ukp-api/api/v2/latihan`. */
  relay: string;
  /** Host + path upstream, hanya dokumentasi (jangan dipanggil langsung). */
  upstream: string;
  /** Query default yang dipakai halaman saat pertama dibuka.
   *  `page`/`size` diambil dari default di service function bundle
   *  (bila tidak ada default di bundle, ditulis `page=1&size=15`
   *  mengikuti pola daftar lain dan ditandai di `note`). */
  params?: Record<string, string | number>;
  /** Path param yang harus diisi dari state (mis. studentId) sebelum
   *  URL bisa dibangun. Bila ada, endpoint TIDAK bisa di-prefetch
   *  tanpa nilai tersebut. */
  requires?: string[];
  /** Detik respons boleh dipakai tanpa revalidasi. */
  ttlSeconds: number;
  confidence: PrefetchConfidence;
  note: string;
}

export interface BlockedEndpoint {
  key: string;
  upstream: string;
  reason: string;
}

export interface PrefetchMenu {
  id: MenuId;
  /** Rute SPA portal. */
  route: string;
  label: string;
  endpoints: PrefetchEndpoint[];
  /** Endpoint menu ini yang SENGAJA tidak di-prefetch + alasannya. */
  blocked: BlockedEndpoint[];
}

/**
 * Peta menu -> endpoint GET yang aman di-prefetch.
 * Makan Siang sengaja berisi daftar kosong: ketiga key-nya
 * (`listMenuMakan`, `listRiwayatMakan`, `detailNutrisi`) tidak punya
 * call-site di bundle utama maupun chunk tersimpan, jadi metodenya
 * belum terverifikasi — lihat PENDING_VERIFICATION.
 */
export const PREFETCH_MAP: Record<MenuId, PrefetchMenu> = {
  beranda: {
    id: "beranda",
    route: "/beranda",
    label: "Beranda",
    endpoints: [
      {
        key: "berandaInfo",
        label: "Ringkasan ujian (summary)",
        relay: "/pijar-api/ukp-api/api/v2/summary-ujian",
        upstream: "ukp-api.pijarsekolah.id /api/v2/summary-ujian",
        ttlSeconds: 120,
        confidence: "confirmed",
        note: "Dipanggil beranda saat mount (Ay.get). Ringkasan berubah bila ada ujian baru.",
      },
      {
        key: "berandaJadwalUjianAKM",
        label: "Jadwal ujian AKM (dashboard)",
        relay: "/pijar/api/exam/v2/jadwal-ujian-dashboard",
        upstream: "api.pijarsekolah.id /exam/v2/jadwal-ujian-dashboard",
        params: { page: 1, size: 4 },
        ttlSeconds: 300,
        confidence: "confirmed",
        note: "Default page=1&size=4 tertulis di service function bundle.",
      },
      {
        key: "berandaKehadiran",
        label: "Kehadiran siswa",
        relay: "/pijar/student/student/v2/attendance/student/:studentId",
        upstream: "student-api.pijarsekolah.id /student/v2/attendance/student/:id",
        requires: ["studentId"],
        ttlSeconds: 300,
        confidence: "confirmed",
        note: "GET terkonfirmasi; studentId diambil dari state profil/global. Prefetch hanya bila id sudah diketahui.",
      },
      {
        key: "berandaHasilUjian",
        label: "Hasil ujian (beranda)",
        relay: "/pijar-api/ukp-api/api/v2/hasil-ujian",
        upstream: "ukp-api.pijarsekolah.id /api/v2/hasil-ujian",
        ttlSeconds: 120,
        confidence: "inferred",
        note: "PIJAR-RESEARCH.md §7 mencatat beranda memanggil endpoint ini, tapi tidak ada call-site di bundle utama (kemungkinan chunk lazy).",
      },
      {
        key: "berandaLatihanSoal",
        label: "Latihan soal (beranda)",
        relay: "/pijar-api/ukp-api/api/v2/latihan",
        upstream: "ukp-api.pijarsekolah.id /api/v2/latihan",
        ttlSeconds: 120,
        confidence: "inferred",
        note: "Thunk berandaLatihanSoal ada; endpoint yang dipakai hampir pasti latihanSoal (GET terkonfirmasi).",
      },
      {
        key: "berandaModulTugas",
        label: "Modul tugas (beranda)",
        relay: "/pijar-api/task-api/task/v3/student-task/portal-list",
        upstream: "task-api.pijarsekolah.id /task/v3/student-task/portal-list",
        params: { page: 1, size: 5 },
        ttlSeconds: 60,
        confidence: "inferred",
        note: "Key berandaModulTugas (/teacherTask/list) tidak punya call-site; widget tugas beranda kemungkinan memakai daftar tugas v3. size=5 asumsi widget ringkas.",
      },
      {
        key: "berandaPopups",
        label: "Popup pengumuman aktif",
        relay: "/pijar/api/event/v2/pengumuman-aktif",
        upstream: "api.pijarsekolah.id /event/v2/pengumuman-aktif",
        ttlSeconds: 300,
        confidence: "inferred",
        note: "Key berandaPopups tidak punya call-site; endpoint sekeluarga (popupListCandidate) terkonfirmasi GET.",
      },
      {
        key: "rumahBelajar",
        label: "Konten terbaru (beranda)",
        relay: "/pijar-api/content-api/content/v2/contents",
        upstream: "content-api.pijarsekolah.id /content/v2/contents",
        ttlSeconds: 600,
        confidence: "confirmed",
        note: "GET terkonfirmasi; dipakai halaman Konten Belajar dan widget beranda (berandaKontenTerbaru tidak punya call-site sendiri).",
      },
      {
        key: "berandaLabMaya",
        label: "Lab maya (beranda)",
        relay: "/pijar-api/content-api/content/v1/list",
        upstream: "content-api.pijarsekolah.id /content/v1/list?type=lab-maya",
        params: { type: "lab-maya" },
        ttlSeconds: 600,
        confidence: "inferred",
        note: "Key tidak punya call-site (kemungkinan legacy); pola list konten stabil, TTL panjang aman.",
      },
    ],
    blocked: [
      {
        key: "berandaKalenderPendidikan",
        upstream: "<host tak terverifikasi> /admin/v1/beranda/kalender_pendidikan",
        reason: "URL bundle rusak: r + '/admin/...' dengan r = objek host -> '[object Object]/admin/...'. Jangan prefetch sampai Pijar memperbaiki.",
      },
      {
        key: "berandaRumahBelajar",
        upstream: "<host tak terverifikasi> /admin/v1/beranda/rumah_belajar",
        reason: "Sama: URL bundle '[object Object]/admin/...'.",
      },
      {
        key: "berandaPengumuman",
        upstream: "<host tak terverifikasi> /admin/v1/beranda/pengumuman",
        reason: "Sama: URL bundle '[object Object]/admin/...'.",
      },
      {
        key: "paktaIntegritas",
        upstream: "<host tak terverifikasi> /admin/v1/beranda/pakta_integritas",
        reason: "Sama: URL bundle '[object Object]/admin/...'. Dipakai halaman /beranda/pakta-integritas.",
      },
    ],
  },

  "konten-belajar": {
    id: "konten-belajar",
    route: "/rumah-belajar",
    label: "Konten Belajar",
    endpoints: [
      {
        key: "rumahBelajar",
        label: "Daftar konten (buku/video/lab)",
        relay: "/pijar-api/content-api/content/v2/contents",
        upstream: "content-api.pijarsekolah.id /content/v2/contents",
        ttlSeconds: 600,
        confidence: "confirmed",
        note: "GET terkonfirmasi; dipakai slice kontenBukuDigital/kontenVideo/labDigital.",
      },
      {
        key: "eduCourseList",
        label: "Daftar kursus",
        relay: "/pijar-api/content-api/educourse/v1/course",
        upstream: "content-api.pijarsekolah.id /educourse/v1/course",
        ttlSeconds: 600,
        confidence: "confirmed",
        note: "GET terkonfirmasi (slice eduCourse).",
      },
      {
        key: "eduCourseCategory",
        label: "Kategori kursus",
        relay: "/pijar-api/content-api/educourse/v1/category",
        upstream: "content-api.pijarsekolah.id /educourse/v1/category",
        ttlSeconds: 3600,
        confidence: "confirmed",
        note: "GET terkonfirmasi; data referensi, jarang berubah.",
      },
    ],
    blocked: [],
  },

  tugas: {
    id: "tugas",
    route: "/tugas",
    label: "Tugas",
    endpoints: [
      {
        key: "daftarTugasNew",
        label: "Daftar tugas (portal, v3)",
        relay: "/pijar-api/task-api/task/v3/student-task/portal-list",
        upstream: "task-api.pijarsekolah.id /task/v3/student-task/portal-list",
        params: { page: 1, size: 15 },
        ttlSeconds: 60,
        confidence: "confirmed",
        note: "GET terkonfirmasi. size=15 mengikuti default daftar v2 (service v3 tidak menulis default di bundle). Halaman revamp (/tugas/daftar-tugas) memakai v3.",
      },
      {
        key: "riwayatTugasNew",
        label: "Riwayat tugas (portal, v3)",
        relay: "/pijar-api/task-api/task/v3/student-task/portal-history",
        upstream: "task-api.pijarsekolah.id /task/v3/student-task/portal-history",
        params: { page: 1, size: 15 },
        ttlSeconds: 60,
        confidence: "confirmed",
        note: "GET terkonfirmasi; tab Riwayat di /tugas. size=15 asumsi mengikuti daftar.",
      },
      {
        key: "daftarPelajaran",
        label: "Daftar mapel tugas (filter)",
        relay: "/pijar-api/task-api/task/v2/student-task/list-mapel-task",
        upstream: "task-api.pijarsekolah.id /task/v2/student-task/list-mapel-task",
        ttlSeconds: 300,
        confidence: "confirmed",
        note: "GET terkonfirmasi; daftar filter mapel, relatif stabil.",
      },
      {
        key: "daftarTugas",
        label: "Daftar tugas (v2, legacy)",
        relay: "/pijar-api/task-api/task/v2/teacherTask",
        upstream: "task-api.pijarsekolah.id /task/v2/teacherTask",
        params: { page: 1, size: 15 },
        ttlSeconds: 60,
        confidence: "confirmed",
        note: "GET terkonfirmasi, default page=1&size=15 tertulis di bundle. LEGACY: halaman revamp memakai v3; prefetch ini hanya bila verifikasi live menunjukkan halaman masih memanggil v2.",
      },
      {
        key: "tugasSiswa",
        label: "Tugas siswa (v2, legacy)",
        relay: "/pijar-api/task-api/task/v2/student-task/list-task",
        upstream: "task-api.pijarsekolah.id /task/v2/student-task/list-task",
        params: { page: 1, size: 15 },
        ttlSeconds: 60,
        confidence: "confirmed",
        note: "GET terkonfirmasi, default page=1&size=15 tertulis di bundle. LEGACY seperti daftarTugas.",
      },
    ],
    blocked: [
      {
        key: "detailTugasNew",
        upstream: "task-api.pijarsekolah.id /task/v3/student-task/detail-task/:id",
        reason: "Butuh id tugas — hanya bisa di-prefetch setelah daftar diketahui (two-stage), bukan saat menu diklik.",
      },
      {
        key: "sendTugasSiswaNew",
        upstream: "task-api.pijarsekolah.id /task/v3/student-task/submit",
        reason: "POST (kirim tugas). Tidak pernah di-prefetch.",
      },
      {
        key: "uploadTaskFile",
        upstream: "task-api.pijarsekolah.id /task/v3/student-task/upload-file",
        reason: "POST (upload file). Tidak pernah di-prefetch.",
      },
      {
        key: "deleteTaskFile",
        upstream: "task-api.pijarsekolah.id /task/v3/student-task/delete-file",
        reason: "DELETE. Tidak pernah di-prefetch.",
      },
      {
        key: "playVideo",
        upstream: "task-api.pijarsekolah.id /task/v3/student-task/play-video/:id",
        reason: "POST — kemungkinan mencatat pemutaran video (efek samping). Tidak pernah di-prefetch.",
      },
    ],
  },

  "kelas-virtual": {
    id: "kelas-virtual",
    route: "/kelas-virtual",
    label: "Kelas Virtual",
    endpoints: [
      {
        key: "kelasVirtual",
        label: "Daftar kelas virtual",
        relay: "/pijar-api/virtual-class-api/virtual-class/v2/classList",
        upstream: "virtual-class-api.pijarsekolah.id /virtual-class/v2/classList",
        ttlSeconds: 300,
        confidence: "confirmed",
        note: "GET terkonfirmasi; satu-satunya panggilan data halaman ini di bundle.",
      },
    ],
    blocked: [],
  },

  "latihan-soal": {
    id: "latihan-soal",
    route: "/latihan-soal",
    label: "Latihan Soal",
    endpoints: [
      {
        key: "latihanSoalMapel",
        label: "Daftar mapel latihan",
        relay: "/pijar-api/ukp-api/api/v2/latihan/mapel",
        upstream: "ukp-api.pijarsekolah.id /api/v2/latihan/mapel",
        ttlSeconds: 600,
        confidence: "confirmed",
        note: "GET terkonfirmasi; daftar filter, stabil. Prefetch dulu — dipakai sebelum daftar soal.",
      },
      {
        key: "latihanSoal",
        label: "Daftar latihan soal",
        relay: "/pijar-api/ukp-api/api/v2/latihan",
        upstream: "ukp-api.pijarsekolah.id /api/v2/latihan",
        params: { page: 1, size: 15 },
        ttlSeconds: 120,
        confidence: "confirmed",
        note: "GET terkonfirmasi. size=15 asumsi mengikuti pola daftar lain (bundle tidak menulis default untuk key ini).",
      },
    ],
    blocked: [
      {
        key: "latihanSoal (detail soal / mulai latihan)",
        upstream: "exam.pijarsekolah.id (SPA ujian terpisah) + ukp-api /api/v2/latihan/...",
        reason: "Memulai latihan/ujian sensitif terhadap waktu nyata (timer, sesi). Daftarnya boleh di-prefetch; MULAI latihan tidak boleh.",
      },
    ],
  },

  nilai: {
    id: "nilai",
    route: "/nilai",
    label: "Nilai",
    endpoints: [
      {
        key: "nilaiTugas",
        label: "Nilai tugas",
        relay: "/pijar-api/task-api/task/v2/student-task/report-score-student",
        upstream: "task-api.pijarsekolah.id /task/v2/student-task/report-score-student",
        ttlSeconds: 300,
        confidence: "confirmed",
        note: "GET terkonfirmasi; tab Nilai Tugas (/nilai/nilai-tugas).",
      },
      {
        key: "nilaiUjian",
        label: "Nilai ujian",
        relay: "/pijar/api/exam/v2/score",
        upstream: "api.pijarsekolah.id /exam/v2/score",
        ttlSeconds: 300,
        confidence: "confirmed",
        note: "GET terkonfirmasi; tab Nilai Ujian.",
      },
      {
        key: "mapelNilaiUjian",
        label: "Nilai ujian per mapel",
        relay: "/pijar/api/exam/v2/score/mapel",
        upstream: "api.pijarsekolah.id /exam/v2/score/mapel",
        ttlSeconds: 300,
        confidence: "confirmed",
        note: "GET terkonfirmasi.",
      },
      {
        key: "cbtNilaiUjian",
        label: "Nilai CBT",
        relay: "/pijar/api/cbt/exam/v3/mobile/score",
        upstream: "api.pijarsekolah.id /cbt/exam/v3/mobile/score",
        ttlSeconds: 300,
        confidence: "confirmed",
        note: "GET terkonfirmasi; halaman memakai react-query useQuery, jadi prefetch idealnya mengisi cache query yang sama (queryKey cbt-...).",
      },
      {
        key: "nilaiUsba",
        label: "Nilai USBA",
        relay: "/pijar-api/usba-api/exams/student",
        upstream: "usba-api.pijarsekolah.id /exams/student",
        ttlSeconds: 300,
        confidence: "confirmed",
        note: "GET terkonfirmasi.",
      },
      {
        key: "typeUsba",
        label: "Jenis ujian USBA",
        relay: "/pijar-api/usba-api/exam-types-student",
        upstream: "usba-api.pijarsekolah.id /exam-types-student",
        ttlSeconds: 3600,
        confidence: "confirmed",
        note: "GET terkonfirmasi; data referensi.",
      },
      {
        key: "jenisUjianNew",
        label: "Jenis ujian (filter nilai)",
        relay: "/pijar/api/exam/v2/score/student-exam-type",
        upstream: "api.pijarsekolah.id /exam/v2/score/student-exam-type",
        ttlSeconds: 3600,
        confidence: "confirmed",
        note: "GET terkonfirmasi; dipakai sebagai filter jenis ujian di halaman nilai.",
      },
    ],
    blocked: [
      {
        key: "statusUjian",
        upstream: "<host tak terverifikasi> /admin/v1/data/hasil_siswa/status_ujian",
        reason: "URL bundle rusak ('[object Object]/admin/...').",
      },
      {
        key: "nilaiUjianSiswaDetail",
        upstream: "<host tak terverifikasi> /admin/v1/data/nilai_ujian_siswa",
        reason: "URL bundle rusak ('[object Object]/admin/...') + butuh konteks detail.",
      },
    ],
  },

  jadwal: {
    id: "jadwal",
    route: "/jadwal",
    label: "Jadwal",
    endpoints: [
      {
        key: "jadwalPelajaran",
        label: "Jadwal pelajaran",
        relay: "/pijar-api/virtual-class-api/virtual-class/v2/schedule/detail/siswa",
        upstream: "virtual-class-api.pijarsekolah.id /virtual-class/v2/schedule/detail/siswa",
        ttlSeconds: 300,
        confidence: "confirmed",
        note: "GET terkonfirmasi; tab Jadwal Pelajaran (/jadwal/jadwal-pelajaran).",
      },
      {
        key: "jadwalUjian",
        label: "Jadwal ujian (AKM)",
        relay: "/pijar/api/exam/v2/jadwal-ujian",
        upstream: "api.pijarsekolah.id /exam/v2/jadwal-ujian",
        ttlSeconds: 300,
        confidence: "confirmed",
        note: "GET terkonfirmasi.",
      },
      {
        key: "cbtJadwalUjian",
        label: "Jadwal ujian CBT",
        relay: "/pijar/api/cbt/exam/v3/mobile/schedule",
        upstream: "api.pijarsekolah.id /cbt/exam/v3/mobile/schedule",
        ttlSeconds: 300,
        confidence: "confirmed",
        note: "GET terkonfirmasi; react-query useQuery (queryKey cbt-jadwal-ujian).",
      },
      {
        key: "cbtCourse",
        label: "Course CBT (filter)",
        relay: "/pijar/api/cbt/exam/v3/mobile/course",
        upstream: "api.pijarsekolah.id /cbt/exam/v3/mobile/course",
        ttlSeconds: 3600,
        confidence: "confirmed",
        note: "GET terkonfirmasi; react-query useQuery (queryKey cbt-course).",
      },
      {
        key: "cbtAcademicYear",
        label: "Tahun ajaran CBT (filter)",
        relay: "/pijar/api/cbt/exam/v3/mobile/school-academic",
        upstream: "api.pijarsekolah.id /cbt/exam/v3/mobile/school-academic",
        ttlSeconds: 3600,
        confidence: "confirmed",
        note: "GET terkonfirmasi; react-query useQuery (queryKey cbt-academic-year).",
      },
      {
        key: "cbtExamType",
        label: "Jenis ujian CBT (filter)",
        relay: "/pijar/api/cbt/exam/v3/mobile/exam-type",
        upstream: "api.pijarsekolah.id /cbt/exam/v3/mobile/exam-type",
        ttlSeconds: 3600,
        confidence: "confirmed",
        note: "GET terkonfirmasi; react-query useQuery (queryKey cbt-exam-type).",
      },
      {
        key: "riwayatUjianMapel",
        label: "Riwayat ujian per mapel",
        relay: "/pijar/api/exam/v2/riwayat-ujian/mapel",
        upstream: "api.pijarsekolah.id /exam/v2/riwayat-ujian/mapel",
        ttlSeconds: 300,
        confidence: "confirmed",
        note: "GET terkonfirmasi; tab Riwayat Ujian.",
      },
    ],
    blocked: [
      {
        key: "detailJadwalCbt",
        upstream: "api.pijarsekolah.id /cbt/exam/v3/mobile/schedule/:id",
        reason: "Butuh id jadwal — two-stage, bukan saat menu diklik. Detail jadwal CBT bisa berisi tautan mulai ujian (sensitif waktu).",
      },
      {
        key: "berandaJadwalUjian",
        upstream: "teacher-api.pijarsekolah.id /exam/v1/list",
        reason: "Tidak ada call-site di bundle utama; PIJAR-RESEARCH.md §7 mencatatnya sebagai panggilan beranda. Verifikasi live dulu (lihat PENDING_VERIFICATION).",
      },
    ],
  },

  presensi: {
    id: "presensi",
    route: "/absensi",
    label: "Presensi",
    endpoints: [
      {
        key: "absensiStudent",
        label: "Absensi siswa",
        relay: "/pijar/student/student/v2/attendance",
        upstream: "student-api.pijarsekolah.id /student/v2/attendance",
        ttlSeconds: 300,
        confidence: "confirmed",
        note: "GET terkonfirmasi (slice absensi).",
      },
      {
        key: "absensiFilterMapel",
        label: "Filter mapel absensi",
        relay: "/pijar/student/student/v2/attendance/filter-course",
        upstream: "student-api.pijarsekolah.id /student/v2/attendance/filter-course",
        ttlSeconds: 600,
        confidence: "confirmed",
        note: "GET terkonfirmasi; daftar filter, stabil.",
      },
    ],
    blocked: [
      {
        key: "absensi",
        upstream: "student-api.pijarsekolah.id /student/v2/attendance/student-list",
        reason: "Tidak ada call-site di bundle utama (kemungkinan dipakai tampilan guru/legacy). Jangan prefetch sampai verifikasi live.",
      },
    ],
  },

  pengumuman: {
    id: "pengumuman",
    route: "/pengumuman",
    label: "Pengumuman",
    endpoints: [
      {
        key: "pengumuman",
        label: "Daftar pengumuman",
        relay: "/pijar-api/notice-api/api/v2/pengumuman",
        upstream: "notice-api.pijarsekolah.id /api/v2/pengumuman",
        params: { page: 1, size: 15, search: "" },
        ttlSeconds: 300,
        confidence: "confirmed",
        note: "GET terkonfirmasi, default page=1&size=15&search='' tertulis di bundle.",
      },
    ],
    blocked: [
      {
        key: "detailPengumuman",
        upstream: "notice-api.pijarsekolah.id /api/v2/pengumuman/:id",
        reason: "Butuh id pengumuman — two-stage setelah daftar diketahui.",
      },
    ],
  },

  pembayaran: {
    id: "pembayaran",
    route: "/transaksi",
    label: "Pembayaran",
    endpoints: [
      {
        key: "listPembayaran",
        label: "Daftar pembayaran",
        relay: "/pijar-api/payment-api/payment/v2/list",
        upstream: "payment-api.pijarsekolah.id /payment/v2/list",
        ttlSeconds: 120,
        confidence: "confirmed",
        note: "GET terkonfirmasi; TTL pendek karena status bayar bisa berubah.",
      },
      {
        key: "riwayatPembayaran",
        label: "Riwayat pembayaran",
        relay: "/pijar-api/payment-api/v2/payment-history",
        upstream: "payment-api.pijarsekolah.id /v2/payment-history",
        params: { page: 1, size: 15, search: "" },
        ttlSeconds: 120,
        confidence: "confirmed",
        note: "GET terkonfirmasi, default page=1&size=15&search='' tertulis di bundle.",
      },
    ],
    blocked: [
      {
        key: "myBill",
        upstream: "payment-api.pijarsekolah.id /payment/v2/my-bill/:id",
        reason: "Butuh id tagihan — two-stage.",
      },
      {
        key: "detailPembayaran",
        upstream: "payment-api.pijarsekolah.id /payment/v2/:id",
        reason: "Butuh id pembayaran — two-stage.",
      },
      {
        key: "mpsUrl",
        upstream: "payment-api.pijarsekolah.id /payment/v2/get-url/:id",
        reason: "GET tapi MEMBUAT tautan/sesi pembayaran (efek samping) + butuh id. Tidak pernah di-prefetch.",
      },
      {
        key: "mpsCallback",
        upstream: "payment-api.pijarsekolah.id /payment/v2/callback",
        reason: "POST (callback pembayaran). Tidak pernah di-prefetch.",
      },
    ],
  },

  obrolan: {
    id: "obrolan",
    route: "/obrolan",
    label: "Obrolan",
    endpoints: [
      {
        key: "kontakList",
        label: "Daftar kontak",
        relay: "/pijar/student/student/v2/contact-list",
        upstream: "student-api.pijarsekolah.id /student/v2/contact-list",
        ttlSeconds: 300,
        confidence: "confirmed",
        note: "GET terkonfirmasi.",
      },
      {
        key: "roomApi",
        label: "Daftar room chat",
        relay: "/pijar-api/chat-api/chat/v2/room",
        upstream: "chat-api.pijarsekolah.id /chat/v2/room",
        ttlSeconds: 60,
        confidence: "confirmed",
        note: "GET terkonfirmasi (varian POST-nya membuat room — hanya GET yang di-prefetch). TTL pendek: pesan baru mengubah urutan room.",
      },
    ],
    blocked: [
      {
        key: "chatHistoryApi",
        upstream: "chat-api.pijarsekolah.id /chat/v2/chat-history/:roomId",
        reason: "Butuh roomId — two-stage setelah daftar room diketahui. Default page=1&size=20 bila sudah ada roomId.",
      },
      {
        key: "roomApi (POST)",
        upstream: "chat-api.pijarsekolah.id /chat/v2/room",
        reason: "POST membuat room baru. Tidak pernah di-prefetch.",
      },
      {
        key: "sendMessageApi",
        upstream: "chat-api.pijarsekolah.id /chat/v2/send-message",
        reason: "POST (kirim pesan). Tidak pernah di-prefetch.",
      },
      {
        key: "registerIdChat",
        upstream: "chat-api.pijarsekolah.id /chat/v2/registration-id",
        reason: "POST (registrasi id chat). Tidak pernah di-prefetch.",
      },
    ],
  },

  "makan-siang": {
    id: "makan-siang",
    route: "/makan-siang",
    label: "Makan Siang",
    // SENGAJA KOSONG — lihat PENDING_VERIFICATION. Jangan isi sampai
    // metode ketiga endpoint di bawah terverifikasi live.
    endpoints: [],
    blocked: [
      {
        key: "listMenuMakan",
        upstream: "api.pijarsekolah.id /free-lunch/food-delivery/v1",
        reason: "Key ada di peta endpoint, tapi TIDAK ADA call-site di bundle utama maupun chunk tersimpan — metode belum terverifikasi. Jangan prefetch.",
      },
      {
        key: "listRiwayatMakan",
        upstream: "api.pijarsekolah.id /free-lunch/food-delivery/v1/student-history",
        reason: "Sama: metode belum terverifikasi.",
      },
      {
        key: "detailNutrisi",
        upstream: "api.pijarsekolah.id /free-lunch/kitchen-menu/v1/detail-nutrition",
        reason: "Sama: metode belum terverifikasi + kemungkinan butuh id menu.",
      },
    ],
  },
};

/**
 * Endpoint yang key-nya ada di peta bundle tapi metodenya belum
 * terverifikasi (tidak ada call-site `Ay.<method>(Bg.<key>)` di bundle
 * utama maupun di 7 chunk tersimpan di research/). Semuanya
 * DIKECUALIKAN dari PREFETCH_MAP sampai verifikasi live (log network
 * pasca-login di browser task) membuktikan mereka GET tanpa efek
 * samping. Menebak GET untuk endpoint yang ternyata POST adalah
 * cara tercepat merusak data — jadi di sini sengaja tidak ditebak.
 */
export const PENDING_VERIFICATION: BlockedEndpoint[] = [
  {
    key: "listMenuMakan",
    upstream: "api.pijarsekolah.id /free-lunch/food-delivery/v1",
    reason: "Menu Makan Siang: metode belum terverifikasi.",
  },
  {
    key: "listRiwayatMakan",
    upstream: "api.pijarsekolah.id /free-lunch/food-delivery/v1/student-history",
    reason: "Menu Makan Siang: metode belum terverifikasi.",
  },
  {
    key: "detailNutrisi",
    upstream: "api.pijarsekolah.id /free-lunch/kitchen-menu/v1/detail-nutrition",
    reason: "Menu Makan Siang: metode belum terverifikasi + kemungkinan butuh id.",
  },
  {
    key: "berandaJadwalUjian",
    upstream: "teacher-api.pijarsekolah.id /exam/v1/list",
    reason: "Riset §7 mencatat sebagai panggilan beranda; tidak ada call-site di bundle utama.",
  },
  {
    key: "berandaHasilUjian",
    upstream: "ukp-api.pijarsekolah.id /api/v2/hasil-ujian",
    reason: "Sama — dicatat riset, tanpa call-site. (Di peta beranda sebagai `inferred`, bukan `confirmed`.)",
  },
  {
    key: "hasilUjian",
    upstream: "ukp-api.pijarsekolah.id /api/v2/hasil-ujian",
    reason: "Key yang sama dengan berandaHasilUjian; tanpa call-site.",
  },
  {
    key: "absensi",
    upstream: "student-api.pijarsekolah.id /student/v2/attendance/student-list",
    reason: "Tanpa call-site; kemungkinan tampilan guru/legacy.",
  },
  {
    key: "examTypes",
    upstream: "teacher-api.pijarsekolah.id /exam/v1/examType",
    reason: "Tanpa call-site di bundle utama.",
  },
  {
    key: "releaseNotes",
    upstream: "notice-api.pijarsekolah.id /api/v2/release-note",
    reason: "Tanpa call-site; kemungkinan halaman info/release note, bukan menu utama.",
  },
];

/**
 * Daftar blokir global: tidak pernah di-prefetch di menu mana pun.
 * POST/PUT/DELETE selalu punya (atau dicurigai punya) efek samping.
 */
export const NEVER_PREFETCH: BlockedEndpoint[] = [
  { key: "login", upstream: "auth-api.pijarsekolah.id /student/login", reason: "POST login." },
  { key: "refreshToken", upstream: "auth-api.pijarsekolah.id /student/refresh-token", reason: "POST refresh token (aliran auth)." },
  { key: "logout", upstream: "auth-api.pijarsekolah.id /student/logout", reason: "POST logout." },
  { key: "kebijakanPrivasi", upstream: "auth-api.pijarsekolah.id /auth/v2/student/tnc", reason: "POST menyetujui TnC." },
  { key: "sendTugasSiswa / sendTugasSiswaNew", upstream: "task-api.pijarsekolah.id /task/v2|v3/student-task/...", reason: "POST kirim tugas." },
  { key: "uploadTaskFile", upstream: "task-api.pijarsekolah.id /task/v3/student-task/upload-file", reason: "POST upload." },
  { key: "deleteTaskFile", upstream: "task-api.pijarsekolah.id /task/v3/student-task/delete-file", reason: "DELETE." },
  { key: "playVideo", upstream: "task-api.pijarsekolah.id /task/v3/student-task/play-video/:id", reason: "POST — kemungkinan mencatat pemutaran." },
  { key: "sendMessageApi", upstream: "chat-api.pijarsekolah.id /chat/v2/send-message", reason: "POST kirim pesan." },
  { key: "registerIdChat", upstream: "chat-api.pijarsekolah.id /chat/v2/registration-id", reason: "POST registrasi." },
  { key: "voteCandidate", upstream: "api.pijarsekolah.id /event/v2/vote-kandidat", reason: "POST voting." },
  { key: "mpsCallback", upstream: "payment-api.pijarsekolah.id /payment/v2/callback", reason: "POST callback pembayaran." },
  { key: "mpsUrl", upstream: "payment-api.pijarsekolah.id /payment/v2/get-url/:id", reason: "GET tapi membuat tautan/sesi pembayaran." },
  { key: "UpdateProfil / UbahPassword", upstream: "student-api.pijarsekolah.id /student/v2/update/...", reason: "PUT ubah data." },
  { key: "updateStatusKelas", upstream: "student-api.pijarsekolah.id /student/v2/update/status/:id", reason: "PUT." },
  { key: "notifTransaksi (PUT)", upstream: "common-api.pijarsekolah.id /notification/v1/notifications", reason: "PUT menandai notifikasi dibaca — hanya varian GET yang boleh di-prefetch." },
  { key: "releaseNotesEdit", upstream: "notice-api.pijarsekolah.id /api/v2/release-note/:id", reason: "PUT." },
  { key: "exam.pijarsekolah.id SPA", upstream: "exam.pijarsekolah.id (aplikasi ujian terpisah)", reason: "Timer ujian + enforcement fullscreen/visibility — tidak boleh di-prefetch atau di-cache." },
];

/** Notifikasi header (lonceng) — GET, dipakai di semua halaman. */
export const GLOBAL_PREFETCH: PrefetchEndpoint = {
  key: "notifTransaksi",
  label: "Notifikasi (lonceng header)",
  relay: "/pijar/common/notification/v1/notifications",
  upstream: "common-api.pijarsekolah.id /notification/v1/notifications",
  ttlSeconds: 60,
  confidence: "confirmed",
  note: "GET terkonfirmasi (varian PUT-nya menandai dibaca — hanya GET yang di-prefetch). TTL pendek.",
};

/**
 * Bangun URL relay same-origin untuk satu endpoint, dengan query
 * default-nya. `pathParams` mengisi placeholder `:nama` di relay
 * (mis. `{ studentId: "123" }`). Bila endpoint `requires` nilai yang
 * tidak diberikan, kembalikan `null` (jangan prefetch).
 */
export function prefetchUrl(
  endpoint: PrefetchEndpoint,
  pathParams: Record<string, string | number> = {},
  extraParams: Record<string, string | number> = {},
): string | null {
  let path = endpoint.relay;
  for (const name of endpoint.requires ?? []) {
    const value = pathParams[name];
    if (value === undefined || value === "") return null;
    path = path.replace(`:${name}`, encodeURIComponent(String(value)));
  }
  const query = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...(endpoint.params ?? {}), ...extraParams })) {
    query.set(k, String(v));
  }
  const qs = query.toString();
  return qs ? `${path}?${qs}` : path;
}

/** Semua URL prefetch (yang bisa dibangun) untuk satu menu. */
export function prefetchUrlsForMenu(
  menuId: MenuId,
  pathParams: Record<string, string | number> = {},
): string[] {
  const menu = PREFETCH_MAP[menuId];
  if (!menu) return [];
  const urls: string[] = [];
  for (const endpoint of menu.endpoints) {
    const url = prefetchUrl(endpoint, pathParams);
    if (url) urls.push(url);
  }
  return urls;
}

/** TTL (detik) yang disarankan untuk satu endpoint, dari key-nya. */
export function ttlForEndpoint(key: string): number | null {
  for (const menu of Object.values(PREFETCH_MAP)) {
    const found = menu.endpoints.find((e) => e.key === key);
    if (found) return found.ttlSeconds;
  }
  if (GLOBAL_PREFETCH.key === key) return GLOBAL_PREFETCH.ttlSeconds;
  return null;
}
