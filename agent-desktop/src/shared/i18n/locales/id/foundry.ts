// id — foundry
export default {
  eyebrow: "Platform data",
  title: "Helix Foundry",
  summary: "Status ontologi dan konektor untuk platform data, dibaca dari API langsung. Token situs tetap di proses utama, jadi layar ini tidak pernah menangani kredensial.",
  refresh: "Muat ulang",
  workspaces: "Ruang kerja",
  owner: "Masuk sebagai",
  ontologies: "Ontologi",
  connectors: "Jenis konektor yang tersedia",
  unavailable: "Foundry tidak dapat dijangkau",
  unavailableHint: "Jalankan stack gabungan dengan docker compose -f compose.stack.yaml up -d. Konsol membaca token situs dari volume secrets yang dipasang, jadi tidak perlu konfigurasi di sini.",
  noWorkspaces: "Belum ada ruang kerja. Buat satu di Foundry, lalu muat ulang.",
  noOntologies: "Belum ada ontologi. Akan muncul di sini setelah konektor disinkronkan dan generasi dijalankan.",
  noKinds: "API tidak melaporkan jenis konektor apa pun."
};
