import { readFileSync } from "node:fs";
import resolve from "@rollup/plugin-node-resolve";
import replace from "@rollup/plugin-replace";
import terser from "@rollup/plugin-terser";
import typescript from "@rollup/plugin-typescript";

const pkg = JSON.parse(readFileSync("./package.json", "utf8"));
const dev = process.env.ROLLUP_WATCH === "true";

export default {
  input: "src/index.ts",
  output: {
    file: "dist/joy-cards.js",
    format: "es",
    sourcemap: dev,
  },
  plugins: [
    replace({ preventAssignment: true, values: { __VERSION__: JSON.stringify(pkg.version) } }),
    resolve(),
    typescript(),
    !dev && terser({ format: { comments: false, ascii_only: true } }),
  ],
};
