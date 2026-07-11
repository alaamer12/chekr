/** @type {import('chekr').ChekrConfig} */
export default {
  checksDir: "./.chekr/checks",
  include: ["**/*.js"],
  gitignore: ".gitignore",
  scanPath: ".",
  bail: false,
  cache: false,
  reporter: "default",
  // cgc: { autoIndex: true }, // Enable Code Graph Context indexing
};
