import { strict as assert } from "node:assert";

const flags = process.argv.slice(2);
const base = flags.includes("--base");
const write = flags.includes("--write");
let step = "checking options";

try {
  if (new Set(flags).size !== flags.length || flags.some(f => !["--base", "--write"].includes(f))) {
    throw Error("Usage");
  }
  if (base && process.env.SIC_MAINNET !== "true") {
    step = "Base requires SIC_MAINNET=true";
    throw Error("Mainnet disabled");
  }
  if (!write) {
    console.log("DRY RUN. No RPC, deployment, key access or signatures.");
    if (base) console.log("Base: approve 0.02 USDC -> postAndAssign -> submit -> accept");
    else console.log("Anvil: DeployLocal -> post -> assign -> submit -> accept\n" +
      "Anvil: postAndAssign -> submit -> advance past review window -> finalize");
  } else {
    step = "loading SDK dependencies";
    const { demonstrate } = await import("./tasks.mjs");
    const run = (...args) => demonstrate({ base, trace: s => { step = s; } }, ...args);
    if (base) {
      const { SIC_POSTER_KEY, SIC_WORKER_KEY } = process.env;
      step = "provide two distinct dedicated Base keys";
      assert(SIC_POSTER_KEY && SIC_WORKER_KEY && SIC_POSTER_KEY !== SIC_WORKER_KEY);
      await run({
        rpcUrl: "https://mainnet.base.org",
        usdc: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        escrow: "0x6A156bB17046cb941B79AC7691b242163F98a472",
      }, SIC_POSTER_KEY, SIC_WORKER_KEY);
    } else {
      step = "starting fresh Anvil and running DeployLocal";
      const { onAnvil } = await import("./anvil.mjs");
      await onAnvil(run);
    }
    console.log("PASS");
  }
} catch {
  // Provider errors can contain request data. Print only our own phase names.
  console.error("Stopped at: " + step + ". Check any prior receipts before retrying.");
  process.exitCode = 1;
}
