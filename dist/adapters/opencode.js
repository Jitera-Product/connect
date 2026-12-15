import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
const packageRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const runtime = [
    "opencode/plugin.js",
    "opencode/connection.js",
    "opencode/mcp.js",
    "dist/project-marker.js",
    "dist/mcp-client.js",
    "dist/proxy.js",
    "dist/discovery.js",
    "dist/environments.js",
    "dist/install/render.js",
];
const loader = 'export { default } from "../jitera-connect/opencode/plugin.js";\n';
function configDir(home) {
    const xdg = process.env["XDG_CONFIG_HOME"];
    return join(xdg && isAbsolute(xdg) ? xdg : join(home, ".config"), "opencode");
}
export const opencode = {
    id: "opencode",
    label: "OpenCode",
    secretStrategy: "inline",
    detect({ home }) {
        const binary = process.platform === "win32" ? "opencode.exe" : "opencode";
        return existsSync(configDir(home)) || existsSync(join(home, ".opencode", "bin", binary)) ||
            (process.env["PATH"] ?? "").split(delimiter).some((dir) => isAbsolute(dir) && existsSync(join(dir, binary)));
    },
    mcpConfigPath({ home }) {
        return join(configDir(home), "plugins", "jitera-connect.js");
    },
    skillsDirs({ home }) {
        return [join(configDir(home), "skills")];
    },
    install(context) {
        const path = this.mcpConfigPath(context);
        const dir = join(configDir(context.home), "jitera-connect");
        if (existsSync(path) && readFileSync(path, "utf8") !== loader) {
            throw new Error(`A different OpenCode plugin already exists at ${path}`);
        }
        const files = new Map();
        for (const file of runtime) {
            files.set(join(dir, file), readFileSync(join(packageRoot, file), "utf8"));
        }
        files.set(join(dir, "package.json"), '{"type":"module"}\n');
        const settings = join(dir, "connection.json");
        if (context.apiKey || !existsSync(settings)) {
            files.set(settings, JSON.stringify({
                url: context.mcpUrl,
                apiKey: context.apiKey,
                environment: context.environment,
                project: context.apiKey ? context.projectUuid : undefined,
            }) + "\n");
        }
        files.set(path, loader);
        let changed = false;
        for (const [file, content] of files) {
            if (existsSync(file) && readFileSync(file, "utf8") === content)
                continue;
            changed = true;
            if (context.dryRun)
                continue;
            mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
            writeFileSync(file, content, { mode: 0o600 });
        }
        if (!context.dryRun)
            chmodSync(settings, 0o600);
        return { path, config: {}, changed };
    },
    uninstall(context) {
        const path = this.mcpConfigPath(context);
        const changed = existsSync(path) && readFileSync(path, "utf8") === loader;
        if (changed && !context.dryRun) {
            rmSync(path);
            const dir = join(configDir(context.home), "jitera-connect");
            for (const file of [...runtime, "package.json", "connection.json"]) {
                rmSync(join(dir, file), { force: true });
            }
        }
        return { path, config: {}, changed };
    },
};
//# sourceMappingURL=opencode.js.map