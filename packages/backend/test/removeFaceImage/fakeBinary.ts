import {
  chmodSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";

export type FakeMode =
  | "success"
  | "swift-error"
  | "protocol-mismatch"
  | "timeout"
  | "process-error";

export type FakeBinary = {
  binaryPath: string;
  cleanup: () => void;
};

/**
 * テスト用の remove-faces 代替実行ファイル。
 * 実際のSwiftやVisionには依存しない。
 */
export const createFakeBinary = (mode: FakeMode): FakeBinary => {
  const dir = mkdtempSync(join(tmpdir(), "removeface-fake-"));
  const scriptPath = join(dir, "fake.cjs");
  const scenarioPath = join(dir, "scenario.json");
  const binaryPath = join(dir, "remove-face");

  writeFileSync(
    scenarioPath,
    JSON.stringify({
      mode,
      delayMs: mode === "timeout" ? 5000 : 0,
    }),
  );

  writeFileSync(
    scriptPath,
    `const fs = require("fs");
const path = require("path");
const scenario = JSON.parse(
  fs.readFileSync(path.join(__dirname, "scenario.json"), "utf8"),
);
const args = process.argv.slice(2);

if (args[0] === "image" && args[1] === "--version") {
  const protocolVersion = scenario.mode === "protocol-mismatch" ? 2 : 1;
  process.stdout.write(JSON.stringify({
    name: "remove-faces-image",
    version: "test",
    protocolVersion,
    platform: "macOS",
    architecture: "arm64",
  }));
  process.exit(0);
}

if (args[0] !== "image" || args[1] !== "--stdio") {
  process.exit(2);
}

let input = "";
process.stdin.on("data", (chunk) => { input += chunk.toString(); });
process.stdin.on("end", () => {
  const request = JSON.parse(input);
  if (scenario.mode === "timeout") {
    setTimeout(() => {}, scenario.delayMs);
    return;
  }
  if (scenario.mode === "process-error") {
    process.stderr.write("fake remove-faces failure");
    process.exit(2);
  }
  if (scenario.mode === "swift-error") {
    process.stdout.write(JSON.stringify({
      protocolVersion: 1,
      requestId: request.requestId,
      ok: false,
      error: { code: "DECODE_FAILED", message: "fake decode failure" },
    }));
    return;
  }
  process.stdout.write(JSON.stringify({
    protocolVersion: 1,
    requestId: request.requestId,
    ok: true,
    image: {
      mimeType: "image/jpeg",
      base64: "ZmFrZQ==",
      width: 100,
      height: 50,
    },
    facesDetected: 1,
    processingMs: 5,
    warnings: [],
  }));
});
`,
  );

  const escapedNode = process.execPath.replace(/"/g, '\\"');
  const escapedScript = scriptPath.replace(/"/g, '\\"');
  writeFileSync(
    binaryPath,
    `#!/bin/bash\nexec "${escapedNode}" "${escapedScript}" "$@"\n`,
  );
  chmodSync(binaryPath, 0o755);

  return {
    binaryPath,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
};
