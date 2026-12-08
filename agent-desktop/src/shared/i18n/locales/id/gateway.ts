export default {
  title: "Gateway",
    toggleUnsupported: "Platform ini dikonfigurasi di Hermes; desktop tidak dapat mengaktifkannya.",
  messagingGateway: "Gateway Pesan",
  platforms: "Platform",
  status: "Status",
  running: "Berjalan",
  stopped: "Berhenti",
  confirmStopTitle: "Hentikan gateway?",
  confirmStopBody:
    "Semua platform IM yang aktif akan kehilangan koneksi dan agen berhenti menerima pesan sampai Anda memulainya kembali.",
  confirmStopConfirm: "Hentikan gateway",
  gatewayHint:
    "Menghubungkan Hermes ke Telegram, Discord, Slack, dan platform lainnya",
  kicker: "Bidang kendali pasca-pengaturan",
  heroSummary:
    "Simpan kredensial gateway secara lokal di Hermes, aktifkan hanya jembatan platform yang Anda butuhkan, dan kelola jalur runtime yang sama yang ditampilkan saat onboarding dari satu bidang kendali desktop.",
  platformsHint:
    "Onboarding menetapkan runtime dan model pertama. Layar ini menjaga layanan gateway dan serah-terima platform tetap selaras setelahnya.",
  supportedBridgesHint:
    "Jembatan yang didukung tetap dinonaktifkan sampai Anda mengaktifkannya. Aktifkan hanya penyedia dan jalur pesan yang harus diekspos oleh mesin ini.",
  platformsEnabled: "{{enabled}}/{{total}} platform diaktifkan",
  imChannels: {
    title: "Kanal IM",
    summary:
      "Feishu, DingTalk, dan WeCom adalah kanal gateway yang direncanakan. Belum terhubung ke desktop ini. Konfigurasikan di Hermes; panel ini hanya pratinjau baca-saja.",
    previewBadge: "Pratinjau",
    managedByHermes: "Dikelola di Hermes",
    feishu: "Feishu (Lark)",
    dingtalk: "DingTalk",
    wecom: "WeCom",
  },
  group: {
    messaging: "Pesan",
    eastern: "Platform Asia",
    async: "Saluran asinkron",
    home: "Otomasi rumah",
  },
  runtimes: {
    title: "Runtimes",
    summary:
      "Registri runtime yang sama seperti di layar penyambutan. Setiap baris menunjukkan apakah runtime siap di mesin ini.",
    registryLabel: "Registri runtime",
    refreshAria: "Pindai ulang registri runtime",
    empty: "Belum ada runtime terpasang. Penyambutan akan memasang Hermes secara default.",
    statusReady: "Runtime siap menjalankan gateway.",
    statusUnavailable: "Runtime belum tersedia di mesin ini.",
    detected: "Terdeteksi",
    responded: "Merespons",
    scanning: "Memindai…",
    localProbesLabel: "Pemindaian gateway lokal",
    localProbesRefreshAria: "Pindai port gateway localhost",
    localProbesEmpty:
      "Tidak ada gateway lokal yang merespons. Buka penyambutan untuk memasang atau menghubungkan.",
    discoveryHint:
      "Runtime ini menyediakan permukaan penemuan yang dapat dipanggil dari layar penyambutan.",
  },
  container: {
    title: "Penemuan kontainer",
    summary:
      "Pindai Docker Desktop untuk runtime yang berpasangan (penyedia lain yang memublikasikan gateway Docker).",
    sharedHint:
      "Registri yang sama dengan layar penyambutan. Pindai ulang di sini setelah memulai atau menghentikan kontainer.",
    statusLabel: "Status pemindaian Docker",
    refreshAria: "Pindai ulang runtime Docker Desktop",
    rescan: "Pindai ulang",
    empty:
      "Tidak ada runtime Docker yang terdeteksi. Pasang Docker Desktop atau mulai kontainer berpasangan.",
    scannedAt: "Pemindaian terakhir {{value}}",
  },
} as const;
