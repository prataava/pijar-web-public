'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  listVaultItems,
  addVaultFiles,
  getVaultBlob,
  deleteVaultItem,
  getVaultUsage,
  formatBytes,
  VAULT_LIMIT_BYTES,
} from '../lib/file-vault';
import type { VaultItem } from '../lib/file-vault';

const dateFmt = new Intl.DateTimeFormat('id-ID', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});

function isImage(item: VaultItem): boolean {
  return item.kind === 'image';
}

/** Apakah item bisa ditampilkan sebagai teks di popup pratinjau. */
function isTextItem(item: VaultItem): boolean {
  if (item.type.startsWith('text/')) return true;
  if (item.type === 'application/json') return true;
  return /\.(txt|csv|md|markdown|json|log|html|htm|css|js|ts|xml)$/i.test(
    item.name,
  );
}

/** Apakah item adalah PDF (ditampilkan lewat iframe di popup pratinjau). */
function isPdfItem(item: VaultItem): boolean {
  return item.type === 'application/pdf' || /\.pdf$/i.test(item.name);
}

/** Ikon dokumen generik (SVG inline, tanpa emoji). */
function FileIcon() {
  return (
    <svg
      className="fv-file-icon"
      viewBox="0 0 24 24"
      width="28"
      height="28"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
      <path d="M9 13h6M9 17h6" />
    </svg>
  );
}

/** Satu kartu item: memuat object URL sendiri untuk gambar, revoke saat lepas. */
function VaultCard({
  item,
  confirmDelete,
  onPreview,
  onDelete,
}: {
  item: VaultItem;
  confirmDelete: boolean;
  onPreview: (
    item: VaultItem,
    url: string,
    blob: Blob | null,
    ownsUrl: boolean,
  ) => void;
  onDelete: (item: VaultItem) => void;
}) {
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [thumbFailed, setThumbFailed] = useState(false);

  useEffect(() => {
    if (!isImage(item)) return;
    let alive = true;
    let url: string | null = null;
    getVaultBlob(item.id)
      .then((blob) => {
        if (!alive) return;
        if (blob) {
          url = URL.createObjectURL(blob);
          setThumbUrl(url);
        } else {
          setThumbFailed(true);
        }
      })
      .catch(() => {
        if (alive) setThumbFailed(true);
      });
    return () => {
      alive = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [item.id]);

  const handleOpen = () => {
    if (isImage(item)) {
      if (thumbUrl) onPreview(item, thumbUrl, null, false);
      return;
    }
    // File non-gambar: ambil blob lalu tampilkan isinya di popup pratinjau.
    getVaultBlob(item.id)
      .then((blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        onPreview(item, url, blob, true);
      })
      .catch(() => {
        /* Gagal ambil blob: biarkan tanpa aksi; pesan error ditangani induk. */
      });
  };

  return (
    <div className="fv-card">
      <button
        type="button"
        className="fv-card-main"
        onClick={handleOpen}
        aria-label={`Lihat ${item.name}`}
      >
        {isImage(item) ? (
          thumbUrl ? (
            <img
              className="fv-thumb"
              src={thumbUrl}
              alt={item.name}
              loading="lazy"
            />
          ) : (
            <span className="fv-thumb-placeholder" aria-hidden="true">
              {thumbFailed ? 'Gambar tidak dapat dimuat' : 'Memuat…'}
            </span>
          )
        ) : (
          <span className="fv-file-thumb" aria-hidden="true">
            <FileIcon />
          </span>
        )}
        <span className="fv-card-name" title={item.name}>
          {item.name}
        </span>
        <span className="fv-card-meta">
          {formatBytes(item.size)} • {dateFmt.format(new Date(item.addedAt))}
        </span>
      </button>
      <button
        type="button"
        className={
          confirmDelete ? 'fv-delete-btn fv-delete-btn--confirm' : 'fv-delete-btn'
        }
        onClick={() => onDelete(item)}
        aria-label={
          confirmDelete ? `Yakin hapus ${item.name}?` : `Hapus ${item.name}`
        }
      >
        {confirmDelete ? 'Yakin hapus?' : 'Hapus'}
      </button>
    </div>
  );
}

export default function FileVault({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const [items, setItems] = useState<VaultItem[]>([]);
  const [totalBytes, setTotalBytes] = useState(0);
  const [count, setCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [preview, setPreview] = useState<{
    item: VaultItem;
    url: string;
    blob: Blob | null;
    ownsUrl: boolean;
  } | null>(null);
  const [previewText, setPreviewText] = useState<string | null>(null);
  const [previewTextState, setPreviewTextState] = useState<
    'idle' | 'loading' | 'done' | 'error'
  >('idle');
  /** Posisi geser popup pratinjau (relatif terhadap tengah layar). */
  const [previewPos, setPreviewPos] = useState<{ x: number; y: number } | null>(
    null,
  );
  /** Ukuran popup pratinjau hasil resize (null = ukuran bawaan CSS). */
  const [previewSize, setPreviewSize] = useState<{
    w: number;
    h: number;
  } | null>(null);
  const previewBoxRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    baseX: number;
    baseY: number;
  } | null>(null);
  const resizeRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    baseW: number;
    baseH: number;
  } | null>(null);
  /** Apakah pointerdown terakhir dimulai di backdrop overlay (bukan di
      dalam box) — membedakan klik backdrop murni dari gestur drag yang
      berakhir di luar box (mousedown di dalam popup, mouseup di luar
      tidak boleh menutup pratinjau). */
  const overlayDownRef = useRef(false);
  const [samar, setSamar] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  // Timer reset tombol konfirmasi hapus, supaya tidak tertahan selamanya.
  const confirmTimerRef = useRef<number | null>(null);

  const refresh = useCallback(async () => {
    const [list, usage] = await Promise.all([listVaultItems(), getVaultUsage()]);
    setItems(list);
    setTotalBytes(usage.totalBytes);
    setCount(usage.count);
  }, []);

  /** Buka popup pratinjau; cabut URL blob lama bila masih dimiliki popup. */
  const openPreview = useCallback(
    (item: VaultItem, url: string, blob: Blob | null, ownsUrl: boolean) => {
      setPreview((cur) => {
        if (cur && cur.ownsUrl) URL.revokeObjectURL(cur.url);
        return { item, url, blob, ownsUrl };
      });
      setPreviewText(null);
      setPreviewTextState('idle');
      setPreviewPos(null);
      setPreviewSize(null);
    },
    [],
  );

  /** Tutup popup pratinjau; cabut URL blob yang dimiliki popup. */
  const closePreview = useCallback(() => {
    setPreview((cur) => {
      if (cur && cur.ownsUrl) URL.revokeObjectURL(cur.url);
      return null;
    });
    setPreviewText(null);
    setPreviewTextState('idle');
    setPreviewPos(null);
    setPreviewSize(null);
  }, []);

  // Muat isi teks saat pratinjau dibuka untuk file teks (dibatasi 200 ribu karakter).
  useEffect(() => {
    if (!preview || !preview.blob || !isTextItem(preview.item)) return;
    let alive = true;
    setPreviewTextState('loading');
    preview.blob
      .text()
      .then((t) => {
        if (!alive) return;
        setPreviewText(
          t.length > 200000
            ? t.slice(0, 200000) +
                '\n… (dipotong — file terlalu besar untuk pratinjau)'
            : t,
        );
        setPreviewTextState('done');
      })
      .catch(() => {
        if (alive) setPreviewTextState('error');
      });
    return () => {
      alive = false;
    };
  }, [preview]);

  // Muat daftar saat popup dibuka.
  useEffect(() => {
    if (!open) return;
    let alive = true;
    setLoading(true);
    setError(null);
    setNotice(null);
    setConfirmId(null);
    closePreview();
    setSamar(false);
    refresh()
      .catch(() => {
        if (alive) setError('Gagal memuat file. Coba tutup lalu buka lagi.');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, refresh, closePreview]);

  // ESC menutup popup (dan pratinjau dulu bila sedang terbuka).
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (preview) {
          closePreview();
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, preview, onClose, closePreview]);

  // Bersihkan timer konfirmasi saat komponen dilepas.
  useEffect(() => {
    return () => {
      if (confirmTimerRef.current !== null) {
        window.clearTimeout(confirmTimerRef.current);
      }
    };
  }, []);

  if (!open) return null;

  const usedPct = VAULT_LIMIT_BYTES > 0 ? (totalBytes / VAULT_LIMIT_BYTES) * 100 : 0;
  const nearFull = usedPct > 80;

  const handleFilesPicked = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploading(true);
    setError(null);
    setNotice(null);
    try {
      const result = await addVaultFiles(Array.from(files));
      await refresh();
      if (result.skipped.length > 0) {
        setNotice(
          `${result.added.length} file ditambahkan, ${result.skipped.length} ditolak: ` +
            result.skipped
              .map((s) => `${s.name} (${s.reason})`)
              .join(', '),
        );
      } else if (result.added.length > 0) {
        setNotice(`${result.added.length} file berhasil ditambahkan.`);
      }
    } catch {
      setError('Gagal menambahkan file. Coba lagi.');
    } finally {
      setUploading(false);
      // Izinkan memilih file yang sama lagi.
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleDelete = async (item: VaultItem) => {
    if (confirmId !== item.id) {
      setConfirmId(item.id);
      if (confirmTimerRef.current !== null) {
        window.clearTimeout(confirmTimerRef.current);
      }
      // Kembalikan tombol ke "Hapus" setelah 4 detik tanpa ketukan kedua.
      confirmTimerRef.current = window.setTimeout(() => setConfirmId(null), 4000);
      return;
    }
    if (confirmTimerRef.current !== null) {
      window.clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = null;
    }
    setConfirmId(null);
    setError(null);
    try {
      await deleteVaultItem(item.id);
      await refresh();
    } catch {
      setError(`Gagal menghapus ${item.name}. Coba lagi.`);
    }
  };

  const handleDownload = (item: VaultItem, url: string) => {
    const a = document.createElement('a');
    a.href = url;
    a.download = item.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    // Beri waktu browser memulai unduhan sebelum URL dicabut.
    window.setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  /** Unduh dari popup pratinjau — selalu pakai URL blob baru supaya URL pratinjau tetap utuh. */
  const handlePreviewDownload = (item: VaultItem) => {
    getVaultBlob(item.id)
      .then((blob) => {
        if (!blob) return;
        handleDownload(item, URL.createObjectURL(blob));
      })
      .catch(() => {
        /* Gagal ambil blob: biarkan tanpa aksi. */
      });
  };

  /** Geser popup pratinjau: mulai dari bilah atas (bukan dari tombol). */
  const onPreviewDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      baseX: previewPos?.x ?? 0,
      baseY: previewPos?.y ?? 0,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  /** Geser popup pratinjau: ikuti pointer. Satu-satunya penjaga: bilah
      geser harus tetap bisa diraih — jaga setidaknya ~100 px lebar dan
      ~48 px tinggi box tetap di dalam viewport (dihitung dari ukuran box
      saat ini, bukan dari viewport/2), supaya popup tidak hilang. */
  const onPreviewDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const box = previewBoxRef.current;
    const nx = d.baseX + (e.clientX - d.startX);
    const ny = d.baseY + (e.clientY - d.startY);
    if (!box) {
      setPreviewPos({ x: nx, y: ny });
      return;
    }
    const rect = box.getBoundingClientRect();
    const curX = previewPos?.x ?? 0;
    const curY = previewPos?.y ?? 0;
    // Posisi baru (kiri/atas box) bila nx/ny diterapkan, dijepit supaya
    // DRAGBAR selalu terjangkau (bukan hanya badan box — dragbar ada di
    // sisi atas box, jadi yang dijaga adalah ujung atasnya): jaga
    // setidaknya 40 px tinggi dan 100 px lebar dragbar tetap di viewport.
    const dragbarH =
      box.querySelector('.fv-preview-dragbar')?.getBoundingClientRect()
        .height ?? 48;
    const keepY = 40;
    const keepX = 100;
    const minLeft = keepX - rect.width;
    const maxLeft = window.innerWidth - keepX;
    const minTop = -(dragbarH - keepY);
    const maxTop = window.innerHeight - keepY;
    setPreviewPos({
      x: Math.min(
        Math.max(nx, curX + minLeft - rect.left),
        curX + maxLeft - rect.left,
      ),
      y: Math.min(
        Math.max(ny, curY + minTop - rect.top),
        curY + maxTop - rect.top,
      ),
    });
  };

  /** Geser popup pratinjau: selesai. */
  const onPreviewDragEnd = () => {
    dragRef.current = null;
  };

  /** Resize popup pratinjau: mulai dari gagang pojok kanan-bawah. */
  const onPreviewResizeStart = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = previewBoxRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    resizeRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      baseW: rect.width,
      baseH: rect.height,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    e.stopPropagation();
  };

  /** Resize popup pratinjau: ikuti pointer, min 280×200, maks viewport. */
  const onPreviewResizeMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = resizeRef.current;
    if (!r || r.pointerId !== e.pointerId) return;
    const w = Math.max(
      280,
      Math.min(window.innerWidth, r.baseW + (e.clientX - r.startX)),
    );
    const h = Math.max(
      200,
      Math.min(window.innerHeight, r.baseH + (e.clientY - r.startY)),
    );
    setPreviewSize({ w, h });
  };

  /** Resize popup pratinjau: selesai. */
  const onPreviewResizeEnd = () => {
    resizeRef.current = null;
  };

  return (
    <div
      className="fv-backdrop"
      onClick={onClose}
      role="presentation"
    >
      <div
        className={samar ? 'fv-modal fv-modal-samar' : 'fv-modal'}
        role="dialog"
        aria-modal="true"
        aria-label="File Saya"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="fv-header">
          <h2 className="fv-title">File Saya</h2>
          <button
            type="button"
            className={
              samar ? 'fv-samar-btn fv-samar-btn--active' : 'fv-samar-btn'
            }
            onClick={() => setSamar((v) => !v)}
            aria-pressed={samar}
            aria-label="Aktifkan tampilan samar"
          >
            Samar
          </button>
          <button
            type="button"
            className="fv-close-btn"
            onClick={onClose}
            aria-label="Tutup File Saya"
          >
            ✕
          </button>
        </div>

        <p className="fv-usage-text">
          {formatBytes(totalBytes)} dari {formatBytes(VAULT_LIMIT_BYTES)} •{' '}
          {count} file
        </p>
        <div
          className="fv-usage-bar"
          role="progressbar"
          aria-valuenow={Math.round(usedPct)}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Pemakaian penyimpanan"
        >
          <div
            className={
              nearFull
                ? 'fv-usage-fill fv-usage-fill--warn'
                : 'fv-usage-fill'
            }
            style={{ width: `${Math.min(usedPct, 100)}%` }}
          />
        </div>
        {nearFull && (
          <p className="fv-usage-warn">
            Penyimpanan hampir penuh — hapus file lama untuk memberi ruang.
          </p>
        )}

        <div className="fv-actions">
          <button
            type="button"
            className="fv-upload-btn"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
          >
            {uploading ? 'Mengunggah…' : 'Upload'}
          </button>
          <button
            type="button"
            className="fv-add-btn"
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading}
          >
            Tambah file
          </button>
          <input
            ref={fileInputRef}
            className="fv-file-input"
            type="file"
            multiple
            accept="image/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip,.rar"
            aria-label="Pilih file untuk diunggah"
            onChange={(e) => void handleFilesPicked(e.target.files)}
          />
        </div>

        {error && (
          <p className="fv-error" role="alert">
            {error}
          </p>
        )}
        {notice && <p className="fv-notice">{notice}</p>}

        {loading ? (
          <p className="fv-loading">Memuat file…</p>
        ) : items.length === 0 ? (
          <div className="fv-empty">
            <p className="fv-empty-title">Belum ada file tersimpan</p>
            <p className="fv-empty-text">
              Simpan foto atau file penting di sini supaya mudah dibuka kapan
              saja, tanpa perlu mengunggahnya ke server.
            </p>
          </div>
        ) : (
          <div className="fv-grid">
            {items.map((item) => (
              <VaultCard
                key={item.id}
                item={item}
                confirmDelete={confirmId === item.id}
                onPreview={openPreview}
                onDelete={handleDelete}
              />
            ))}
          </div>
        )}

        <div className="fv-footer">
          <button type="button" className="fv-close-action" onClick={onClose}>
            Tutup
          </button>
        </div>

        {preview && (
          <div
            className="fv-preview-overlay"
            onPointerDown={(e) => {
              overlayDownRef.current = e.target === e.currentTarget;
            }}
            onClick={() => {
              if (overlayDownRef.current) closePreview();
              overlayDownRef.current = false;
            }}
            role="presentation"
          >
            <div
              ref={previewBoxRef}
              className="fv-preview-box"
              role="dialog"
              aria-modal="true"
              aria-label={`Pratinjau ${preview.item.name}`}
              onClick={(e) => e.stopPropagation()}
              style={
                previewPos || previewSize
                  ? {
                      transform: previewPos
                        ? `translate(${previewPos.x}px, ${previewPos.y}px)`
                        : undefined,
                      width: previewSize ? previewSize.w : undefined,
                      height: previewSize ? previewSize.h : undefined,
                      // Ukuran hasil resize boleh sampai selebar/setinggi
                      // viewport — lepas batas bawaan max-width/max-height.
                      maxWidth: previewSize ? 'none' : undefined,
                      maxHeight: previewSize ? 'none' : undefined,
                    }
                  : undefined
              }
            >
              {/* Bilah atas popup pratinjau: pegang dan geser untuk memindah,
                  tombol Sembunyikan langsung menyembunyikan popup. */}
              <div
                className="fv-preview-dragbar"
                onPointerDown={onPreviewDragStart}
                onPointerMove={onPreviewDragMove}
                onPointerUp={onPreviewDragEnd}
                onPointerCancel={onPreviewDragEnd}
              >
                <span className="fv-preview-grip" aria-hidden="true" />
                <span className="fv-preview-draghint">Geser untuk memindah</span>
                <button
                  type="button"
                  className="fv-preview-hide"
                  onClick={closePreview}
                  aria-label="Sembunyikan pratinjau"
                >
                  Sembunyikan
                </button>
                <button
                  type="button"
                  className="fv-preview-close"
                  onClick={closePreview}
                  aria-label="Tutup pratinjau"
                >
                  ✕
                </button>
              </div>
              {/* Isi pratinjau: wadah yang bisa di-scroll — yang mengecil
                  saat resize hanya jendelanya, isinya tetap utuh. */}
              <div className="fv-preview-body">
              {isImage(preview.item) ? (
                <img
                  className="fv-preview-img"
                  src={preview.url}
                  alt={preview.item.name}
                />
              ) : isTextItem(preview.item) ? (
                previewTextState === 'loading' ? (
                  <p className="fv-preview-loading">Memuat isi file…</p>
                ) : previewTextState === 'error' ? (
                  <p className="fv-preview-loading">
                    Isi file tidak dapat dibaca.
                  </p>
                ) : (
                  <pre className="fv-preview-text">{previewText ?? ''}</pre>
                )
              ) : isPdfItem(preview.item) ? (
                <iframe
                  className="fv-preview-pdf"
                  src={preview.url}
                  title={preview.item.name}
                />
              ) : (
                <div className="fv-preview-info">
                  <FileIcon />
                  <p className="fv-preview-info-text">
                    Pratinjau tidak tersedia untuk jenis file ini.
                  </p>
                  <p className="fv-preview-meta">
                    {formatBytes(preview.item.size)} •{' '}
                    {preview.item.type || 'file'}
                  </p>
                </div>
              )}
              <p className="fv-preview-name">{preview.item.name}</p>
              <div className="fv-preview-actions">
                <button
                  type="button"
                  className="fv-preview-download"
                  onClick={() => handlePreviewDownload(preview.item)}
                >
                  Unduh
                </button>
              </div>
              </div>
              {/* Gagang resize di pojok kanan-bawah: seret untuk mengecilkan/
                  membesarkan jendela pratinjau (isi tidak berubah). */}
              <div
                className="fv-preview-resize"
                role="separator"
                aria-orientation="vertical"
                aria-label="Ubah ukuran pratinjau"
                onPointerDown={onPreviewResizeStart}
                onPointerMove={onPreviewResizeMove}
                onPointerUp={onPreviewResizeEnd}
                onPointerCancel={onPreviewResizeEnd}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
