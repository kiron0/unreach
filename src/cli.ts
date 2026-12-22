import chalk from "chalk";
import { createCommand, parseArgs } from "./cli/args.js";
import { runWithExit } from "./cli/handler.js";
import { showHomePage } from "./cli/ui.js";

async function main(): Promise<void> {
  if (process.argv.length === 2) {
    if (process.stdout.isTTY) showHomePage();
    else createCommand().outputHelp();
    return;
  }
  if (process.argv[2] === "check-update") {
    await createCommand().parseAsync();
    return;
  }

  const args = parseArgs();
  if (!args.interactive) {
    await runWithExit(args);
    return;
  }
  if (!process.stdin.isTTY) {
    console.error(
      chalk.red("\n❌ Error: Interactive mode requires a TTY terminal."),
    );
    process.exitCode = 1;
    return;
  }
  const { convertToScanOptions, showInteractiveMenu } =
    await import("./cli/interactive.js");
  const answers = await showInteractiveMenu(args.cwd);
  await runWithExit({ ...args, ...convertToScanOptions(answers) });
}

main().catch((error: unknown) => {
  if (error instanceof Error && error.name === "ExitPromptError") {
    process.exitCode = 130;
    return;
  }
  console.error("Unexpected error:", error);
  process.exitCode = 1;
});
