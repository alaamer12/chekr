import { defineConfig } from "../../src/contracts/index.ts";

export default defineConfig({
  targets: {
    source: {
      root: ".",
      mode: "full",
      include: ["src/**/*.js"],
      exclude: [],
      gitignore: false,
    },
  },
  checkers: {
    "function-duplication": {
      module: "../../tests/fixtures/duplication",
      target: "source",
    },
  },
  profiles: {
    review: {
      failFast: false,
      grouping: "none",
      format: "agent",
    },
  },
  invocations: {
    review: { profile: "review" },
  },
});
