import * as fs from "fs";
import * as os from "os";
import { fileURLToPath } from "url";
import { Worker } from "worker_threads";
import { parseFile, type ParseOutcome } from "./parser.js";

const FILES_PER_BATCH = 40;
const MIN_FILES_FOR_WORKERS = 400;
const MAX_WORKERS = 6;

export interface ParseRequest {
  id: number;
  files: string[];
  maxFileSize: number;
}
export interface ParseResponse {
  id: number;
  outcomes: ParseOutcome[];
}

type OnParsed = (file: string, outcome: ParseOutcome) => void;

function workerPath(): string | null {
  const candidate = fileURLToPath(new URL("./worker.js", import.meta.url));
  return fs.existsSync(candidate) ? candidate : null;
}

async function parseInWorkers(
  script: string,
  files: string[],
  maxFileSize: number,
  onParsed: OnParsed,
): Promise<void> {
  const batches: string[][] = [];
  for (let i = 0; i < files.length; i += FILES_PER_BATCH) {
    batches.push(files.slice(i, i + FILES_PER_BATCH));
  }
  const size = Math.min(
    MAX_WORKERS,
    Math.max(1, os.availableParallelism() - 1),
    batches.length,
  );
  let next = 0;

  const runWorker = () =>
    new Promise<void>((resolve, reject) => {
      const worker = new Worker(script);
      const assign = () => {
        if (next >= batches.length) {
          void worker.terminate();
          resolve();
          return;
        }
        const id = next++;
        const request: ParseRequest = { id, files: batches[id], maxFileSize };
        worker.postMessage(request);
      };
      worker.on("message", ({ id, outcomes }: ParseResponse) => {
        outcomes.forEach((outcome, index) =>
          onParsed(batches[id][index], outcome),
        );
        assign();
      });
      worker.on("error", reject);
      assign();
    });

  await Promise.all(Array.from({ length: size }, runWorker));
}

export async function parseFiles(
  files: string[],
  maxFileSize: number,
  onParsed: OnParsed,
): Promise<void> {
  const script = files.length >= MIN_FILES_FOR_WORKERS ? workerPath() : null;
  if (script) {
    await parseInWorkers(script, files, maxFileSize, onParsed);
    return;
  }
  for (const file of files) onParsed(file, parseFile(file, maxFileSize));
}
