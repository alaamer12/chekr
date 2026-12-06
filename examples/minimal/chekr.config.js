import { defineConfig } from "../../packages/cli/src/contracts/index.js";

export default defineConfig({
  targets: {
    source: {
      root: ".",
      include: ["src/**/*.js"],
      exclude: [],
      gitignore: false,
    },
  },
  checkers: {
    "no-debugger": {
      module: "./.chekr/checks/no-debugger.js",
      target: "source",
    },
  },
});
