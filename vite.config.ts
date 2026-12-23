import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  const define: Record<string, string> = {};
  // Only this backend has verified paired reminder columns. Keep an explicit
  // rollout override for other projects and rollback builds. This does not
  // enable the notification transport.
  if (mode !== 'sample' && mode !== 'test' && env.VITE_AUTH_BACKEND === 'owned' &&
      (env.VITE_OWNED_SUPABASE_URL || env.VITE_SUPABASE_URL) === 'https://zzoeywmurqiqticikyaf.supabase.co' &&
      env.VITE_TASK_REMINDER_SCHEMA === undefined) {
    define['import.meta.env.VITE_TASK_REMINDER_SCHEMA'] = JSON.stringify('1');
  }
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
    define['import.meta.env.VITE_IOS_TESTFLIGHT_CODE'] = JSON.stringify(env.VITE_IOS_TESTFLIGHT_CODE ?? 'Pwaf1EjD');
    define['import.meta.env.VITE_BETA_RESEARCH'] = JSON.stringify(env.VITE_BETA_RESEARCH ?? '1');
    // Enable transactional client invoicing through the Supabase ledger.
    define['import.meta.env.VITE_BILLING_MODE'] = JSON.stringify('ledger');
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
  ...(mode === 'sample' && process.env.VITE_TASK_PUSH_TRANSPORT_ONLY === '1' ? {
    build: { rollupOptions: { input: path.resolve(__dirname, 'push-diagnostics.html') } },
  } : {}),
  server: {
    host: "::",
    port: 8080,
    // Local campaign originals are not public app assets. Retain Vite's default exclusions.
    fs: { deny: [".env", ".env.*", "*.{crt,pem,key,p12,pfx,cer,der}", ".npmrc", ".yarnrc.yml", "**/.git/**", "**/Spacetime Creative Library/**"] },
    watch: { ignored: ["**/Spacetime Creative Library/**"] },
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
