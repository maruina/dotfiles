import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const templatePath = resolve(repositoryRoot, "dot_pi/agent/modify_private_settings.json.tmpl");
const sourceOnly = { skip: existsSync(templatePath) ? false : "requires the chezmoi source template" };

function renderSettings(profile, input) {
  const rendered = execFileSync("chezmoi", ["--source", repositoryRoot, "--override-data", JSON.stringify({ profile }), "execute-template"], {
    encoding: "utf8",
    input: readFileSync(templatePath, "utf8"),
  });
  return JSON.parse(execFileSync("sh", ["-c", rendered], {
    encoding: "utf8",
    input: JSON.stringify(input),
  }));
}

test("work settings remove cost-router and migrate the retired OpenAI default", sourceOnly, () => {
  const input = {
    packages: ["/old/packages/cost-router"],
    defaultProvider: "ai-gw-openai",
    defaultModel: "openai/gpt-6.1-sol",
    defaultThinkingLevel: "high",
    enabledModels: ["openai/gpt-6.1-sol", "ai-gw-logical/glm-5-3-flash"],
  };
  const settings = renderSettings("work", input);
  const gatewayPackages = settings.packages.filter((entry) => entry.endsWith("/packages/dd-ai-gateway"));
  assert.equal(gatewayPackages.length, 1);
  assert.ok(gatewayPackages[0].endsWith("/dd/.worktrees/datadog-pi-packages/maruina-fix-google-frontier-routing/packages/dd-ai-gateway"));
  assert.ok(settings.packages.every((entry) => !entry.includes("cost-router")));
  assert.equal(settings.defaultProvider, "openai");
  assert.equal(settings.defaultModel, "gpt-6.1-sol");
  assert.equal(settings.defaultThinkingLevel, input.defaultThinkingLevel);
  assert.deepEqual(settings.enabledModels, input.enabledModels);
  assert.deepEqual(renderSettings("work", settings), settings);
});

test("work settings preserve other defaults and allow an empty input", sourceOnly, () => {
  const settings = renderSettings("work", { defaultProvider: "baseten", defaultModel: "deepseek-v4-1-flash-1017" });
  assert.equal(settings.defaultProvider, "baseten");
  assert.equal(settings.defaultModel, "deepseek-v4-1-flash-1017");
  const empty = renderSettings("work", {});
  assert.equal(empty.defaultProvider, undefined);
  assert.equal(empty.defaultModel, undefined);
});

test("work settings cap Opus compaction and preserve other compaction choices", sourceOnly, () => {
  const input = {
    compaction: {
      enabled: false,
      reserveTokens: 20000,
      modelOverrides: {
        "anthropic/claude-opus-5-6": { reserveTokens: 16384, keepRecentTokens: 10000 },
        "google/gemini-4-neon": { reserveTokens: 30000 },
      },
    },
  };
  const settings = renderSettings("work", input);
  assert.deepEqual(settings.compaction, {
    ...input.compaction,
    modelOverrides: {
      ...input.compaction.modelOverrides,
      "anthropic/claude-opus-5-6": { reserveTokens: 600000, keepRecentTokens: 10000 },
    },
  });
  assert.deepEqual(renderSettings("work", {}).compaction, {
    modelOverrides: { "anthropic/claude-opus-5-6": { reserveTokens: 600000 } },
  });
  assert.deepEqual(renderSettings("work", settings), settings);
  assert.deepEqual(renderSettings("personal", input).compaction, input.compaction);
  assert.equal(renderSettings("personal", {}).compaction, undefined);
});

test("personal settings do not migrate runtime defaults or install cost-router", sourceOnly, () => {
  const settings = renderSettings("personal", { defaultProvider: "ai-gw-openai", defaultModel: "openai/gpt-6.1-sol" });
  assert.equal(settings.defaultProvider, "ai-gw-openai");
  assert.equal(settings.defaultModel, "openai/gpt-6.1-sol");
  assert.ok(settings.packages.every((entry) => !entry.includes("cost-router")));
});
