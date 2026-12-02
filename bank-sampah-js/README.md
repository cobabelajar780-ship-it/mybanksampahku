# Bank Sampah

## Menjalankan aplikasi

1. Pasang Node.js 22.13 atau lebih baru.
2. Buka terminal di folder proyek ini.
3. Jalankan `npm start`.
4. Buka http://127.0.0.1:3000.

Database SQLite `banksampah.sqlite` dibuat otomatis di folder proyek saat server pertama kali dijalankan. Jangan membuka `index.html` langsung; aplikasi perlu dijalankan melalui server agar API dan database tersedia.

Saat pertama kali dibuka, aplikasi meminta Anda membuat username dan password admin. Username harus 3-32 karakter; password minimal 12 karakter. Nasabah baru dapat membuat akun dengan username dan password (minimal 8 karakter) melalui **Daftar sebagai nasabah baru**. Username harus 3-32 karakter dan hanya boleh berisi huruf, angka, titik, garis bawah, atau tanda hubung. Username harus unik. Password disimpan dalam bentuk hash di database.

Nasabah yang mendaftar dapat langsung login untuk melihat profil, saldo, dan transaksi miliknya sendiri. Akun nasabah tidak dapat mengakses fitur pengelolaan admin.

Admin dapat melihat **Rekap Bulanan** untuk memilih bulan, meninjau jumlah transaksi, berat sampah yang disetor, nilai setoran dan penarikan, selisih, serta rincian transaksi.

Data aplikasi disimpan di database lokal. Buat salinan cadangan file `banksampah.sqlite` secara berkala. Perubahan data lama yang tersimpan di browser akan dipindahkan otomatis saat login pertama setelah server dan database tersedia.
