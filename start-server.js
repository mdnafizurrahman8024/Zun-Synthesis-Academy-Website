const crypto = require("crypto");
const net = require("net");
const { spawn } = require("child_process");

const host = process.env.HOST || "127.0.0.1";
const firstPort = Number(process.env.PORT || 8000);
const lastPort = firstPort + 10;
const pythonCommands =
  process.platform === "win32"
    ? ["py", "-3", "-m", "uvicorn"]
    : ["python3", "-m", "uvicorn"];

function isPortFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.unref();
    server.once("error", () => resolve(false));
    server.once("listening", () => server.close(() => resolve(true)));
    server.listen(port, host);
  });
}

async function findFreePort() {
  for (let port = firstPort; port <= lastPort; port += 1) {
    if (await isPortFree(port)) return port;
  }
  throw new Error(
    `No free port found in the range ${firstPort}-${lastPort}.`
  );
}

async function start() {
  const port = await findFreePort();
  const secret = crypto.randomBytes(36).toString("base64url");
  const command = pythonCommands[0];
  const args = pythonCommands.slice(1).concat([
    "app.main:app",
    "--host",
    host,
    "--port",
    String(port),
  ]);

  console.log(`Starting Zun Synthesis Academy at http://${host}:${port}`);

  const child = spawn(command, args, {
    cwd: __dirname,
    env: { ...process.env, JWT_SECRET: process.env.JWT_SECRET || secret },
    stdio: "inherit",
  });

  child.on("error", (error) => {
    if (error.code === "ENOENT" && process.platform === "win32") {
      const fallback = spawn("python", args, {
        cwd: __dirname,
        env: { ...process.env, JWT_SECRET: process.env.JWT_SECRET || secret },
        stdio: "inherit",
      });
      fallback.on("error", (fallbackError) => {
        console.error(`Unable to start Python: ${fallbackError.message}`);
        process.exit(1);
      });
      fallback.on("exit", (code) => process.exit(code ?? 1));
      return;
    }
    console.error(`Unable to start the server: ${error.message}`);
    process.exit(1);
  });

  child.on("exit", (code) => process.exit(code ?? 1));

  const forwardSignal = (signal) => {
    if (!child.killed) child.kill(signal);
  };
  process.once("SIGINT", forwardSignal);
  process.once("SIGTERM", forwardSignal);
}

start().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
