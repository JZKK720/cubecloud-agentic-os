export default {
  "title": "Rencana",
  "subtitle": "Buat sketsa RFC dalam markdown. Tiap heading menjadi tugas Kanban saat dispatch.",
  "savedPlans": "Plan tersimpan",
  "empty": "Belum ada plan. Buat di sisi kanan.",
  "composer": "Komposer",
  "titlePlaceholder": "Judul plan",
  "parse": "Parse",
  "save": "Simpan plan",
  "parsedSteps": "Step ter-parse",
  "confirmDelete": "Hapus plan ini?",
  "dispatched": "Dispatched",
  "dispatchedAt": "Dispatch terakhir {{when}}",
  "dispatch": "Dispatch ke Kanban",
  "dispatchResult": "Hasil dispatch",
  "dispatchResultSummary": "{{count}} step terkirim ke papan Kanban.",
  "noTaskId": "(tidak ada task id)",
  "emptyDetail": "Pilih plan di kiri, atau buat yang baru.",
  "owner": "pemilik: {{name}}",
  "dependsOn": "bergantung pada {{ids}}",
  "stepSingular": "langkah",
  "stepPlural": "langkah",
  "remoteUnsupported": "Plan hanya lokal. Beralih ke mode lokal atau SSH-tunnel untuk memakai surface ini.",


  // Autoplan briefs (V2 Step 15 — gstack /autoplan)
  "briefsTitle": "Ringkasan keputusan",
  "briefsHint": "Langkah yang membawa skill plan-tune dipindai untuk pertanyaan inline. Isi untuk menyempurnakan rencana sebelum mengirim.",
  "noBriefs": "Tidak ada ringkasan keputusan untuk rencana ini.",
  "buildBriefs": "Pindai untuk ringkasan",
  "applyAnswers": "Terapkan jawaban",
  "answersApplied": "Jawaban dimasukkan ke dalam rencana.",
  "briefRequired": "Wajib",

  // Careful precheck (V2 Step 9 — gstack /careful)
  carefulWarning: "Rencana berisi perintah destruktif",
  carefulVerdict: "Putusan: {{verdict}}",
  carefulReason: "{{reason}}",
  carefulReview: "Tinjau perintah",
  carefulDismiss: "Abaikan",  samplePlan: `# Rencana selamat datang

Ini adalah rencana awal untuk membantu Anda mengubah ide menjadi langkah yang
bisa dijalankan. Edit markdown di bawah lalu klik **Parse** untuk menyegarkan
daftar langkah.

## Ringkasan
Tur singkat antarmuka orkestrator. Di sini kami memakai markdown biasa: setiap
judul menjadi satu langkah. Gunakan baris \`Owner:\` dan \`Depends on:\` untuk
menandai penanggung jawab dan urutan. Tag seperti \`#mvp\` tampil sebagai filter
di papan.

## Siapkan layar selamat datang
Owner: joey
Langkah kecil yang menghubungkan dialog selamat datang ke alur orientasi.
Saat pertama dijalankan, tiga tombol pengatur diinisialisasi dari skill
design-taste-frontend #mvp.

## Sambungkan penggeser pengatur
Depends on: Siapkan layar selamat datang
Simpan variasi / struktur / kepadatan ke berkas JSON di profil dan suntikkan ke
system prompt.

## Gabungkan modal selamat datang ke tata letak
Modal ini sebaiknya menjadi salah satu antarmuka yang bisa disembunyikan dan
diingat per profil.
`,

  kanban: {
    title: "Papan Kanban",
    placeholder: "Judul tugas baru",
    add: "Tambah tugas",
    empty: "Belum ada tugas di kolom ini.",
    complete: "Selesaikan",
    block: "Blokir",
  },
} as const;
