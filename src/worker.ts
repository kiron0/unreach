import { parentPort } from "worker_threads";
import type { ParseRequest, ParseResponse } from "./lib/parse-pool.js";
import { parseFile } from "./lib/parser.js";

parentPort?.on("message", ({ id, files, maxFileSize }: ParseRequest) => {
  const response: ParseResponse = {
    id,
    outcomes: files.map((file) => parseFile(file, maxFileSize)),
  };
  parentPort?.postMessage(response);
});
