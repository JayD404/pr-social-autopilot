# Public Monitoring Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Beri pengguna Google terverifikasi akses monitoring tanpa undangan, hanya Primary punya kontrol penuh.

**Architecture:** Clerk memverifikasi sesi dan akun Google. Express menetapkan peran berdasarkan ID, memeriksa blokir SQLite dan menyaring data sebelum dikirim ke React.

**Tech Stack:** Node 24, Express, SQLite, Clerk, React, Vitest, Playwright.

**Spec:** docs/superpowers/specs/2027-01-02-public-monitoring-design.md

## Global Constraints

Native, lokal dan offline saja di `control-center`; tanpa commit, deployment, kontak Clerk, perubahan runner atau produksi. Fixture di 3117, simulasi saldo hanya 3107. Audit Asia/Makassar. Jangan ubah mode Clerk selama implementasi.

## Review Focus

- ID Primary tidak valid: startup gagal, tidak ada promosi otomatis.
- Admin lama atau penerima undangan lama: hanya Viewer.
- Login ulang atau perubahan email: blokir ID tetap berlaku.
- Kesalahan SSH, log, ID peristiwa dan notifikasi keuangan tidak boleh membocorkan teks privat.
- Viewer diblokir saat SSE aktif: stream berhenti dan UI menghapus data.

### 1. Identitas dan kebijakan

- [ ] Di `tests/identity.test.ts`, `tests/invitations.test.ts`, `tests/clerk.test.ts` uji `expect(ids.login(profile)?.role).toBe('viewer')`, konfigurasi tidak valid, migrasi Admin, undangan lama, Primary kebal blokir dan login ulang setelah blokir menghasilkan null. Jalankan `npx --no-install vitest run tests/identity.test.ts tests/invitations.test.ts tests/clerk.test.ts` dan pastikan gagal sebelum implementasi.
- [ ] Di `shared/access.ts` tetapkan `Member={id:string;role:'primary'|'viewer'}` dan daftar izin per rute. Di `server/identity.ts` implementasikan `login(profile:Profile):Member|null`, `setBlocked(id:string,blocked:boolean):void`, `directory():Directory`; simpan waktu bergabung dan profil tanpa menimpa blokir, pertahankan audit, abaikan grant lama. `server/clerk.ts` isi Profile dari ID, email Google terverifikasi, nama, avatar dan waktu login Clerk. Hapus adapter undangan di sana dan `tests/fixtureAccess.ts`.
- [ ] Ulangi tes yang sama hingga lulus.

### 2. API dan realtime

- [ ] Di `tests/access.test.ts` masukkan penanda privat ke log, reason, error, notifikasi, saldo dan profil; pastikan snapshot, operations dan SSE bebas penanda, akses tulis/finance Viewer 403, anonim 401, POST undangan tidak tersedia, pembacaan stream selesai saat diblokir. Jalankan `npx --no-install vitest run tests/access.test.ts tests/http.test.ts` untuk melihat kegagalan.
- [ ] Di `server/access.ts` panggil login setelah autentikasi, terima hanya `{id,blocked}` untuk POST `/api/users` oleh Primary. Ganti `project` dengan daftar kolom aman dan label log berdasarkan jenis. Di `server/http.ts` gunakan proyeksi yang sama sebelum setiap kiriman dan batasi data sistem internal ke Primary. Pertahankan CSRF, Host/Origin, no-store dan batas sesi.
- [ ] Ulangi kedua tes HTTP hingga lulus.

### 3. UI dan verifikasi

- [ ] Di `e2e/server.ts` sediakan dua identitas fixture saja; `e2e/identity.spec.ts` uji dua konteks browser, navigasi tanpa finance, blokir/buka blokir via keyboard, penghapusan data saat blokir, dan lebar 390/960/1440. Jalankan `npx --no-install playwright test e2e/identity.spec.ts` sebelum perubahan UI.
- [ ] Hapus klaim undangan di `src/Identity.tsx`. Ubah `src/Users.tsx` dan `src/identity.css` menjadi daftar profil, status, tombol blokir bernama unik, audit WITA. Sesuaikan `src/App.tsx`, `src/Alerts.tsx`, `src/Balances.tsx`, `src/Overview.tsx`, `src/Inventory.tsx`, `src/balancePreview.ts` dan `src/api.ts` dengan peran dan sesi baru. Dokumentasikan tahap aktivasi terpisah di `docs/clerk.md`.
- [ ] Verifikasi `npm run check`, `npm test`, `npm run build:test` dan Playwright identitas lulus. Review independen perubahan lokal sebelum merekomendasikan aktivasi Public.
