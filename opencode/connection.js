import { readFileSync } from "node:fs";

import { resolveStudioUrl } from "../dist/environments.js";
import { readProjectMarker } from "../dist/project-marker.js";

export function connection(directory) {
  const marker = readProjectMarker(directory);
  const projectUuid = marker?.project?.trim();
  if (!projectUuid) return;
  try {
    const settings = JSON.parse(readFileSync(new URL("../connection.json", import.meta.url), "utf8"));
    if (settings.project && settings.project !== projectUuid) return;
    if (marker.environment && resolveStudioUrl(marker.environment) !== resolveStudioUrl(settings.environment)) {
      return;
    }
    const apiKey = settings.apiKey || process.env.JITERA_API_KEY;
    if (!settings.url || !apiKey) return;
    return { url: settings.url, apiKey, projectUuid, agents: marker.agents };
  } catch {
    return;
  }
}
