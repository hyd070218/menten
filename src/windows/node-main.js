import process from "node:process";
import { startServer } from "./server.js";

let server;

async function shutdown(code = 0) {
  if (!server) process.exit(code);
  const current = server;
  server = null;
  const timer = setTimeout(() => process.exit(code), 1500);
  timer.unref();
  current.close(() => process.exit(code));
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
process.on("uncaughtException", (error) => {
  console.error(`MVS_FATAL ${error?.stack || error}`);
  shutdown(1);
});
process.on("unhandledRejection", (error) => {
  console.error(`MVS_FATAL ${error?.stack || error}`);
  shutdown(1);
});

async function main() {
  try {
    const requestedPort = Number(process.env.MVS_PORT || 0);
  const result = await startServer({ port: Number.isFinite(requestedPort) ? requestedPort : 0 });
    server = result.server;
    console.log(`MVS_READY ${result.url}`);
  } catch (error) {
    console.error(`MVS_FATAL ${error?.stack || error}`);
    process.exit(1);
  }
}

main();
