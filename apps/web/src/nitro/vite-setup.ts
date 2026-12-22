// Force Nitro's Vite prod setup into the server bundle. Without this import
// the setup module is tree-shaken out, the default SSR renderer falls back to
// a real fetch() of the request URL, and Vercel answers 508
// INFINITE_LOOP_DETECTED because the function calls itself.
// @ts-expect-error virtual module provided by the Nitro Vite plugin
import "#nitro-vite-setup";

export default function viteSetupPlugin() {}
