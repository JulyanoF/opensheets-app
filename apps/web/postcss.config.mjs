// Tailwind roda como plugin do Vite (@tailwindcss/vite); sem PostCSS.
// A presença deste arquivo impede o Vite de subir a árvore e carregar
// um postcss.config legado da raiz do repositório.
const config = {
  plugins: {},
};

export default config;
