import { runProxy } from "../dist/proxy.js";
import { connection } from "./connection.js";

await runProxy(
  () => {
    const binding = connection(process.argv[2]);
    if (!binding) throw new Error("Run npx @jitera/connect init in this repository and restart OpenCode.");
    return binding;
  },
  { input: process.stdin, output: process.stdout, log: process.stderr }
);
