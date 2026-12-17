import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const define: Record<string, string> = {};
  // Lovable injects its managed Cloud settings into preview processes. Explicit
  // owned settings keep auth, recovery and every function URL on one backend.
  if (mode !== "sample" && mode !== "test" && env.VITE_AUTH_BACKEND === "owned" && env.VITE_OWNED_SUPABASE_URL) {
    const names = ["URL", "PUBLISHABLE_KEY", "PROJECT_ID"];
    for (const name of names) {
      const value = env[`VITE_OWNED_SUPABASE_${name}`];
      if (!value) throw new Error(`Missing owned backend setting: ${name}`);
      define[`import.meta.env.VITE_SUPABASE_${name}`] = JSON.stringify(value);
    }
    if (env.VITE_OWNED_SUPABASE_URL !== `https://${env.VITE_OWNED_SUPABASE_PROJECT_ID}.supabase.co`) {
      throw new Error("Owned backend URL and project do not match");
    }
  }
  if (mode === 'production') {
    // Web pilot: allow client/project setup only; keep invoice and existing pricing writes disabled until the separately approved ledger rollout.
    define['import.meta.env.VITE_BILLING_MODE'] = JSON.stringify('read-only');
    define['import.meta.env.VITE_BILLING_EARLIER'] = JSON.stringify('automatic');
    define['import.meta.env.VITE_BILLING_CLIENT_SETUP'] = JSON.stringify('enabled');
  }
  if (mode === 'sample') {
    // Prevent account access even if the normal development environment is configured.
    define['import.meta.env.VITE_SUPABASE_URL'] = JSON.stringify('http://127.0.0.1:5176/offline');
    define['import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY'] = JSON.stringify('sample');
    define['import.meta.env.VITE_AUTH_BACKEND'] = JSON.stringify('sample');
  }
  return {
  define,
  server: {
    host: "::",
    port: 8080,
    hmr: {
      overlay: false,
    },
  },
  plugins: [react(), mode === "development" && componentTagger()].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
    dedupe: ["react", "react-dom", "react/jsx-runtime", "react/jsx-dev-runtime", "@tanstack/react-query", "@tanstack/query-core"],
  },
  };
});
