// lib/file-vault.ts
// Simpanan File & Foto — penyimpanan lokal di browser (IndexedDB).
// File HANYA tersimpan di perangkat ini; tidak pernah dikirim ke server,
// tidak ada API, tidak ada unggahan. Per-perangkat: file di HP tidak
// muncul di laptop, dan sebaliknya.

export type VaultFileKind = 'image' | 'other';

export interface VaultItem {
  id: string;
  name: string;
  type: string;
  size: number;
  addedAt: number;
  kind: VaultFileKind;
}

export interface VaultUsage {
  totalBytes: number;
  count: number;
}

/** Batas total simpanan: 100 MB. */
export const VAULT_LIMIT_BYTES = 100 * 1024 * 1024;

const DB_NAME = 'pijar-file-vault';
const STORE_NAME = 'files';
const DB_VERSION = 1;

/** Bentuk record yang disimpan di IndexedDB (item + isi file). */
interface VaultRecord extends VaultItem {
  blob: Blob;
}

// ---------------------------------------------------------------------------
// Pembantu IndexedDB (promise + pesan galat Bahasa Indonesia)
// ---------------------------------------------------------------------------

/** Janji untuk satu IDBRequest; galat diterjemahkan ke Bahasa Indonesia. */
function janjiRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(terjemahGalat(req.error));
  });
}

/** Janji yang selesai saat transaksi commit, gagal saat transaksi abort. */
function janjiTransaksi(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(terjemahGalat(tx.error));
    tx.onerror = () => reject(terjemahGalat(tx.error));
  });
}

/** Ubah galat IndexedDB menjadi Error berbahasa Indonesia yang jelas. */
function terjemahGalat(err: unknown): Error {
  if (err instanceof Error) {
    const nama = (err as DOMException).name ?? '';
    if (nama === 'QuotaExceededError') {
      return new Error(
        'Penyimpanan penuh: kuota penyimpanan browser habis. Hapus sebagian file simpanan lalu coba lagi.',
      );
    }
    if (nama === 'InvalidStateError' || nama === 'VersionError') {
      return new Error(
        'Penyimpanan lokal sedang bermasalah. Tutup tab lain dari situs ini lalu coba lagi.',
      );
    }
    if (nama === 'SecurityError' || nama === 'NotAllowedError') {
      return new Error(
        'Browser memblokir penyimpanan lokal untuk situs ini. Periksa pengaturan privasi/penyimpanan browser Anda.',
      );
    }
    if (err.message) return new Error(err.message);
  }
  return new Error('Gagal mengakses penyimpanan lokal (IndexedDB).');
}

/** Satu koneksi DB yang dipakai ulang selama halaman hidup. */
let janjiDb: Promise<IDBDatabase> | null = null;
/** Penanda internal: database ada tapi object store 'files' hilang
 *  (lihat bukaDbDenganVersi) — pemanggil harus coba versi lebih tinggi. */
const STORE_MISSING = 'VAULT_STORE_MISSING';
/** Versi DB yang terakhir berhasil dicoba; naik saat self-heal. */
let versiDb = DB_VERSION;

/** Buka database pada satu versi tertentu; tolak bila store hilang. */
function bukaDbDenganVersi(version: number): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(DB_NAME, version);
    } catch (e) {
      // Buka sinkron melempar (mis. DB rusak): jangan biarkan janji
      // yang ditolak ini tersimpan sebagai janjiDb selamanya — bukaDb
      // yang mengatur ulang janjiDb=null pada kegagalan (lihat bawah).
      reject(terjemahGalat(e));
      return;
    }
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        // Database sudah ada di versi ini TANPA store 'files':
        // onupgradeneeded tidak akan terpanggil lagi pada versi yang
        // sama, dan semua transaksi akan gagal NotFoundError. Tutup
        // lalu minta pemanggil mencoba versi +1 supaya upgrade jalan.
        db.close();
        reject(new Error(STORE_MISSING));
        return;
      }
      resolve(db);
    };
    req.onerror = () => {
      const err = req.error;
      if (err && err.name === 'VersionError') {
        // DB sudah ada di versi LEBIH TINGGI (mis. hasil self-heal
        // sesi sebelumnya): pemanggil harus mencoba versi lebih tinggi.
        // Bawa namanya apa adanya supaya bukaDb bisa mengenalinya.
        const e = new Error('VERSION_ERROR');
        e.name = 'VersionError';
        reject(e);
        return;
      }
      reject(terjemahGalat(err));
    };
    req.onblocked = () => {
      reject(
        new Error(
          'Penyimpanan lokal diblokir karena tab lain masih memakai versi lama. Tutup tab lain dari situs ini lalu coba lagi.',
        ),
      );
    };
  });
}

/** Buka (atau buat) database; lempar Error Indonesia bila tidak bisa.
 *  SELF-HEAL (temuan 3, Des 2026): bila database sudah ada di versi
 *  saat ini TANPA object store 'files' — mis. pernah dibuka polos
 *  tanpa onupgradeneeded (probe luar, DevTools, atau crash di tengah
 *  upgrade) — vault sebelumnya rusak permanen: setiap refresh()
 *  melempar NotFoundError dan pengguna hanya melihat "Gagal memuat
 *  file" padahal vault kosong. Sekarang: tutup lalu buka dengan versi
 *  +1 supaya onupgradeneeded membuat store-nya; bila DB sudah di
 *  versi lebih tinggi (hasil heal sesi lalu), naikkan juga versinya.
 *  Maks. 3 percobaan; kegagalan total TIDAK di-cache — janjiDb
 *  dilepas supaya buka ulang vault bisa mencoba lagi. */
function bukaDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(
      new Error(
        'Penyimpanan lokal (IndexedDB) tidak tersedia di browser ini. Coba perbarui browser atau matikan mode privat.',
      ),
    );
  }
  if (!janjiDb) {
    const p: Promise<IDBDatabase> = (async () => {
      let version = versiDb;
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const db = await bukaDbDenganVersi(version);
          versiDb = version;
          return db;
        } catch (e) {
          const msg = e instanceof Error ? e.message : '';
          const nama = e instanceof Error ? e.name : '';
          if (msg === STORE_MISSING || nama === 'VersionError') {
            version = version + 1;
            continue;
          }
          throw e;
        }
      }
      throw new Error('Gagal mengakses penyimpanan lokal (IndexedDB).');
    })();
    janjiDb = p;
    // Kegagalan total jangan di-cache: lepas supaya percobaan berikut
    // bisa membuka lagi (sebelumnya janji yang ditolak tersimpan
    // selamanya, jadi sekali gagal = gagal terus sampai reload).
    p.catch(() => {
      if (janjiDb === p) janjiDb = null;
    });
  }
  return janjiDb;
}

/** Ambil semua record dari store (dipakai list/usage). */
async function ambilSemuaRecord(): Promise<VaultRecord[]> {
  const db = await bukaDb();
  const tx = db.transaction(STORE_NAME, 'readonly');
  const store = tx.objectStore(STORE_NAME);
  const hasil = await janjiRequest(store.getAll());
  await janjiTransaksi(tx);
  return hasil as VaultRecord[];
}

/** ID unik; pakai crypto.randomUUID bila ada, fallback manual bila tidak. */
function buatId(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID();
  }
  return (
    'vault-' +
    Date.now().toString(36) +
    '-' +
    Math.random().toString(36).slice(2, 10) +
    '-' +
    Math.random().toString(36).slice(2, 10)
  );
}

/** 'image' bila tipe MIME diawali 'image/', selain itu 'other'. */
function tentukanKind(type: string): VaultFileKind {
  return type.startsWith('image/') ? 'image' : 'other';
}

/** Buang Blob dari record agar yang keluar hanya metadata (VaultItem). */
function keItem(r: VaultRecord): VaultItem {
  return {
    id: r.id,
    name: r.name,
    type: r.type,
    size: r.size,
    addedAt: r.addedAt,
    kind: r.kind,
  };
}

// ---------------------------------------------------------------------------
// API publik
// ---------------------------------------------------------------------------

/** Daftar semua file simpanan, terbaru dulu. */
export async function listVaultItems(): Promise<VaultItem[]> {
  const semua = await ambilSemuaRecord();
  semua.sort((a, b) => b.addedAt - a.addedAt || (a.id < b.id ? 1 : -1));
  return semua.map(keItem);
}

/**
 * Simpan file-file ke brankas lokal.
 * File kosong (0 byte) ditolak; file yang membuat total melewati
 * VAULT_LIMIT_BYTES (100 MB) ditolak; sisanya disimpan.
 */
export async function addVaultFiles(
  files: File[] | FileList,
): Promise<{
  added: VaultItem[];
  skipped: { name: string; reason: string }[];
}> {
  if (!files) {
    throw new Error('Tidak ada file yang dipilih.');
  }
  const daftar = Array.from(files);
  const added: VaultItem[] = [];
  const skipped: { name: string; reason: string }[] = [];

  // Hitung pemakaian saat ini sekali di awal, lalu perbarui per file.
  const pemakaian = await getVaultUsage();
  let total = pemakaian.totalBytes;

  for (const file of daftar) {
    if (file.size === 0) {
      skipped.push({ name: file.name, reason: 'file kosong' });
      continue;
    }
    if (total + file.size > VAULT_LIMIT_BYTES) {
      skipped.push({ name: file.name, reason: 'melebihi batas 100 MB' });
      continue;
    }
    const record: VaultRecord = {
      id: buatId(),
      name: file.name,
      type: file.type,
      size: file.size,
      addedAt: Date.now(),
      kind: tentukanKind(file.type),
      blob: file,
    };
    try {
      const db = await bukaDb();
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record);
      await janjiTransaksi(tx);
    } catch (e) {
      // Kuota habis di tengah jalan: lewati file ini, lanjut ke berikutnya.
      if (
        e instanceof Error &&
        e.message.includes('kuota penyimpanan browser habis')
      ) {
        skipped.push({
          name: file.name,
          reason: 'kuota penyimpanan browser habis',
        });
        continue;
      }
      throw terjemahGalat(e);
    }
    total += file.size;
    added.push(keItem(record));
  }

  return { added, skipped };
}

/** Ambil isi file sebagai Blob, atau null bila id tidak ditemukan. */
export async function getVaultBlob(id: string): Promise<Blob | null> {
  const db = await bukaDb();
  const tx = db.transaction(STORE_NAME, 'readonly');
  const store = tx.objectStore(STORE_NAME);
  const record = await janjiRequest(store.get(id));
  await janjiTransaksi(tx);
  const r = record as VaultRecord | undefined;
  return r ? r.blob : null;
}

/** Hapus satu file simpanan. Tidak galat bila id tidak ada. */
export async function deleteVaultItem(id: string): Promise<void> {
  const db = await bukaDb();
  const tx = db.transaction(STORE_NAME, 'readwrite');
  tx.objectStore(STORE_NAME).delete(id);
  await janjiTransaksi(tx);
}

/** Total ukuran + jumlah file yang tersimpan. */
export async function getVaultUsage(): Promise<VaultUsage> {
  const semua = await ambilSemuaRecord();
  let totalBytes = 0;
  for (const r of semua) totalBytes += r.size;
  return { totalBytes, count: semua.length };
}

/**
 * Format ukuran ala Indonesia: '120 B', '850 KB', '1,2 MB', '2,5 GB'.
 * Koma sebagai pemisah desimal, maksimal 1 angka di belakang koma.
 */
export function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '0 B';
  const satuan = ['B', 'KB', 'MB', 'GB', 'TB'];
  let nilai = n;
  let i = 0;
  while (nilai >= 1024 && i < satuan.length - 1) {
    nilai /= 1024;
    i += 1;
  }
  const teks =
    i === 0
      ? String(Math.round(nilai))
      : nilai.toLocaleString('id-ID', { maximumFractionDigits: 1 });
  return `${teks} ${satuan[i]}`;
}
