import { spawn } from "child_process";
import { RemoveFaceImageError } from "./errors";

export type ChildProcessResult = {
  stdout: Buffer;
  stderr: string;
  code: number | null;
};

const STDERR_TAIL_BYTES = 8 * 1024;

/**
 * remove-faces を1回起動し、標準出力・標準エラー・終了コードを返す。
 * 入力は文字列として標準入力へ書き、必ず end() する。
 */
export const runRemoveFaceProcess = (
  binaryPath: string,
  args: string[],
  input: string | null,
  timeoutMs: number,
  maxStdoutBytes: number,
): Promise<ChildProcessResult> =>
  new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(binaryPath, args, {
        stdio: ["pipe", "pipe", "pipe"],
        shell: false,
      });
    } catch {
      reject(
        new RemoveFaceImageError(
          "BINARY_NOT_FOUND",
          "failed to start the remove-faces process",
        ),
      );
      return;
    }

    let settled = false;
    let stdoutBytes = 0;
    let stderr = "";
    const stdoutChunks: Buffer[] = [];
    let timer: NodeJS.Timeout | undefined;

    const cleanup = () => {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    };

    const terminate = () => {
      try {
        child.kill("SIGTERM");
      } catch {
        return;
      }
      const killTimer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          // already exited
        }
      }, 1000);
      killTimer.unref();
    };

    const fail = (error: RemoveFaceImageError) => {
      if (settled) return;
      settled = true;
      cleanup();
      terminate();
      reject(error);
    };

    timer = setTimeout(() => {
      fail(
        new RemoveFaceImageError(
          "TIMEOUT",
          "remove-faces process timed out",
        ),
      );
    }, timeoutMs);

    child.on("error", (error: NodeJS.ErrnoException) => {
      const code =
        error.code === "ENOENT" ? "BINARY_NOT_FOUND" : "BINARY_NOT_EXECUTABLE";
      fail(
        new RemoveFaceImageError(
          code,
          code === "BINARY_NOT_FOUND"
            ? "remove-faces binary was not found"
            : "remove-faces binary could not be executed",
        ),
      );
    });

    child.stdout.on("data", (chunk: Buffer) => {
      if (settled) return;
      stdoutBytes += chunk.length;
      if (stdoutBytes > maxStdoutBytes) {
        fail(
          new RemoveFaceImageError(
            "RESPONSE_TOO_LARGE",
            "remove-faces response exceeded the size limit",
          ),
        );
        return;
      }
      stdoutChunks.push(chunk);
    });

    child.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-STDERR_TAIL_BYTES);
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        stdout: Buffer.concat(stdoutChunks),
        stderr,
        code,
      });
    });

    child.stdin.on("error", () => {
      // EPIPE after an early child exit is handled by the close/error events.
    });
    if (input !== null) {
      child.stdin.write(input);
    }
    child.stdin.end();
  });
