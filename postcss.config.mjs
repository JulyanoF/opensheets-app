// OpenMonetis: Tailwind roda como plugin do Vite (@tailwindcss/vite).
// Este arquivo neutraliza o postcss.config.mjs do opensheets antigo, que
// apontava para "@tailwindcss/postcss" (não instalado) e quebrava o build.
const config = {
  plugins: {},
};

export default config;
