import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // O Tauri 2 serve a UI a partir de um endereço local em desenvolvimento
  // e a partir dos ficheiros empacotados em produção. Manter a porta fixa
  // evita surpresas no `tauri dev`.
  server: {
    port: 1420,
    strictPort: true,
  },
  build: {
    // O Tauri espera o resultado do build em `dist/`.
    outDir: "dist",
  },
});
