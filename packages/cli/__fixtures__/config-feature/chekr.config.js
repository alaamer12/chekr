/** @type {import('chekr').ChekrConfig} */
export default {
  checksDir: "./.chekr/checks",
  include: ["src/**/*.js"],
  gitignore: null,
  scanPath: ".",
  bail: false,
  cache: false,
  reporter: "json",
  steps: [
    {
      id: "check_alpha",
      step: 1,
      // Overrides the rule's WEIGHT default (5), still isolated from check_beta.
      config: { WEIGHT: 5 },
    },
    {
      id: "check_beta",
      step: 2,
    },
  ],
};
