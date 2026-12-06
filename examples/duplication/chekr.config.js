import { defineConfig } from "../../packages/cli/src/contracts/index.js";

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
      module: "../../packages/cli/__fixtures__/duplication",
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
