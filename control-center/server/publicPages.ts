const contact = '<a href="mailto:bcoc41998@gmail.com">bcoc41998@gmail.com</a>'
const pages = {
  '/about': {
    title: 'PR.SOCIAL Control Center',
    body: `<p>Pantau kesehatan server, aktivitas akun, dan peringatan operasional dari satu dasbor.</p>
      <h2>Cara mendapatkan akses</h2>
      <p>Masuk atau daftar dengan Google. Kami menggunakan alamat email terverifikasi untuk mengenali akun serta nama dan foto profil untuk menampilkan identitas pengguna.</p>
      <p>Pengguna baru mendapat akses baca sebagai Viewer. Anda bisa melihat grafik, alias akun, dan log yang telah disaring. Hanya pengelola yang dapat mengubah konfigurasi atau melihat informasi keuangan.</p>
      <h2>Butuh bantuan?</h2><p>Hubungi pengelola di ${contact}.</p>`,
  },
  '/privacy': {
    title: 'Kebijakan privasi',
    body: `<p>PR.SOCIAL Control Center menggunakan data akun Google untuk memverifikasi identitas, mengatur akses, dan menjaga keamanan dasbor.</p>
      <h2>Data yang kami simpan</h2>
      <p>Kami menyimpan nama, alamat email, tautan foto profil, ID pengguna Clerk, status akses, serta waktu bergabung dan login terakhir. Pengelola dapat melihat profil ini. Viewer lain tidak dapat melihat direktori pengguna.</p>
      <h2>Layanan yang kami gunakan</h2>
      <p>Google memverifikasi akun Anda. Clerk mengelola autentikasi dan sesi menggunakan cookie. Cloudflare meneruskan dan melindungi lalu lintas situs. Kami tidak menjual data Anda atau menggunakannya untuk iklan.</p>
      <h2>Penyimpanan dan penghapusan</h2>
      <p>Profil disimpan selama akun terdaftar. Catatan audit akses di dasbor, seperti pendaftaran, pemblokiran, dan pembukaan blokir, disimpan maksimal 90 hari. Status blokir terpisah dari riwayat audit.</p>
      <p>Untuk meminta salinan, koreksi, atau penghapusan akun dan data pribadi, kirim permintaan dari email terdaftar ke ${contact}. Kami akan memverifikasi identitas Anda sebelum memprosesnya. Penghapusan akun dasbor tidak menghapus akun Google Anda.</p>`,
  },
  '/terms': {
    title: 'Ketentuan penggunaan',
    body: `<p>Dengan menggunakan PR.SOCIAL Control Center, Anda setuju untuk menggunakan dasbor hanya sesuai hak akses akun Anda.</p>
      <h2>Penggunaan yang diizinkan</h2>
      <p>Gunakan akun Google milik sendiri dan jaga keamanan sesi. Viewer boleh membaca data pemantauan yang tersedia. Jangan membagikan data operasional tanpa izin, mencoba mengakses informasi yang dibatasi, atau mengganggu layanan.</p>
      <h2>Ketersediaan dan akses</h2>
      <p>Data dapat terlambat ketika koneksi server terputus. Periksa waktu pembaruan sebelum mengambil keputusan. Pengelola dapat membatasi akses untuk menjaga keamanan atau menangani pelanggaran.</p>
      <p>Untuk pertanyaan atau keberatan atas pembatasan akses, hubungi ${contact}.</p>`,
  },
}

export const publicPages = Object.entries(pages).map(([path,{title,body}])=>({path,html:`<!doctype html>
<html lang="id"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title} · PR.SOCIAL</title><link rel="icon" href="/favicon.svg">
<style>
body{margin:auto;max-width:43rem;padding:clamp(1.2rem,5vw,4rem);background:#0a1115;color:#c2d0d4;font:1.05rem/1.7 system-ui,sans-serif;overflow-wrap:anywhere}
header,nav{display:flex;align-items:center;flex-wrap:wrap;gap:1.2rem}header{justify-content:space-between;color:white;font-weight:700}
img{vertical-align:middle;margin-right:.6rem}main{margin:3rem 0}h1,h2{color:#f1f5f5;line-height:1.2;text-wrap:balance}h1{font-size:clamp(2rem,6vw,3rem);letter-spacing:-.04em}h2{font-size:1.3rem;margin-top:2rem}
p{text-wrap:pretty}a{color:#52edc5;text-underline-offset:.25em}nav{border-top:1px solid #33454c;padding-top:1.4rem;font-size:.95rem}
</style><header><span><img alt="" src="/favicon.svg" width="32">PR.SOCIAL</span><a href="/login">Masuk dengan Google</a></header>
<main><h1>${title}</h1>${body}</main><nav aria-label="Informasi"><a href="/about">Tentang</a><a href="/privacy">Privasi</a><a href="/terms">Ketentuan</a></nav></html>`}))
