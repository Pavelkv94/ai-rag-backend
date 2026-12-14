import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    // src/config/env.ts reads these at import time
    env: {
      AWS_REGION: "eu-central-1",
      KNOWLEDGE_BASE_ID: "kb-test",
      MODEL_ID: "model-test",
      APP_ENV: "test",
    },
  },
});
