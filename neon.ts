import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  // Declare your Neon services here
  preview: {
    // browser origins that may open a live query; run `neon deploy --update-existing` after changing
    realtime: { allowedOrigins: ['http://localhost:8787', 'http://localhost:5173', 'https://twiggy-genie-01mi.onrender.com', 'https://twiggy-genie-phi-six.vercel.app'] },
  },
  auth: false,
  // Branch policy: per-branch tuning
  branch: (branch) => {
    if (branch.isDefault) {
      // Default branch: no overrides, uses project defaults
      return {};
    }
    if (!branch.exists) {
      // New non-default branches: auto-expire
      // Run `neon checkout <name>` to create a new branch with these settings
      return { ttl: "7d" };
    }
    // Existing branch: no changes
    return {};
  },
});
