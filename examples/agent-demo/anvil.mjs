import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { setTimeout as pause } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { ANVIL } from "../../sdk/scripts/anvilAccounts.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));

export async function onAnvil(run) {
  const port = await new Promise((resolve, reject) => {
    const server = createServer().on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
  const rpcUrl = "http://127.0.0.1:" + port;
  const node = spawn("anvil", ["--host", "127.0.0.1", "--port", String(port),
    "--chain-id", "31337", "--silent"], { stdio: "ignore", windowsHide: true });
  let failed = false;
  node.on("error", () => { failed = true; });
  try {
    for (let i = 0; i < 100; i++) {
      if (failed || node.exitCode !== null) throw Error("Anvil not running");
      const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_chainId", params: [] });
      const response = await fetch(rpcUrl, {
        method: "POST", headers: { "content-type": "application/json" }, body,
        signal: AbortSignal.timeout(1000),
      }).catch(() => null);
      if (response) {
        if ((await response.json()).result !== "0x7a69") throw Error("Wrong local chain");
        break;
      }
      if (i === 99) throw Error("Anvil startup timed out");
      await pause(100);
    }
    // DeployLocal mints to the public poster fixture. No real keys needed.
    const deployment = spawnSync("forge", ["script", "script/DeployLocal.s.sol:DeployLocal",
      "--rpc-url", rpcUrl, "--broadcast", "--non-interactive"], {
      cwd: root, windowsHide: true, encoding: "utf8", timeout: 120_000,
      env: { ...process.env, PRIVATE_KEY: ANVIL.poster.privateKey, NO_COLOR: "1" },
    });
    if (deployment.status !== 0) throw Error("DeployLocal failed");
    const usdc = deployment.stdout.match(/\bUSDC\s+(0x[\da-f]{40})\b/i)?.[1];
    const escrow = deployment.stdout.match(/\bESCROW\s+(0x[\da-f]{40})\b/i)?.[1];
    if (!usdc || !escrow) throw Error("Missing DeployLocal output");
    await run({ rpcUrl, usdc, escrow }, ANVIL.poster.privateKey, ANVIL.worker.privateKey);
  } finally {
    if (node.pid && node.exitCode === null) node.kill();
  }
}
