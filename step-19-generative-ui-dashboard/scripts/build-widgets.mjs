import { fileURLToPath } from "node:url";
import { build } from "vite";
import { viteSingleFile } from "vite-plugin-singlefile";

const widgets = fileURLToPath(new URL("../widgets/", import.meta.url));
for (const name of ["orders", "sales", "kpis", "form", "task"]) {
  await build({
    configFile: false,
    root: fileURLToPath(new URL(`../widgets/pages/${name}/`, import.meta.url)),
    plugins: [viteSingleFile()],
    esbuild: { jsx: "automatic" },
    build: { outDir: `${widgets}dist/${name}`, emptyOutDir: true },
  });
}
