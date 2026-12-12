import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createSicClient, hashPayload } from "../../sdk/src/client.ts";
import { sicEscrowAbi } from "../../sdk/src/abi.ts";
import { ANVIL } from "../../sdk/scripts/anvilAccounts.ts";

const require = createRequire(new URL("../../sdk/package.json", import.meta.url));
const { createPublicClient, http, parseEventLogs, erc20Abi, getAddress, zeroAddress } = require("viem");
const amount = 20_000n;
const spec = "Add 19 and 23. Return the decimal sum.";
const result = String(19 + 23);

export async function demonstrate({ base, trace }, options, posterKey, workerKey) {
  trace("chain and account checks");
  const rpc = createPublicClient({ transport: http(options.rpcUrl), cacheTime: 0 });
  const chain = base ? 8453 : 31337;
  assert.equal(await rpc.getChainId(), chain);
  if (base) assert.equal(process.env.SIC_MAINNET, "true");
  const client = privateKey => createSicClient({ ...options, privateKey });
  const [poster, worker] = await Promise.all([client(posterKey), client(workerKey)]);
  assert.equal(poster.chainId, chain);
  assert.equal(worker.chainId, chain);
  assert.notEqual(poster.account, worker.account);

  trace("version, token, fee and balance checks");
  const { escrow, usdc } = poster;
  const config = await poster.readConfig();
  assert.equal(config.version, "SICEscrow-0.3.0");
  assert.equal(config.mainnetEnabled, base);
  assert.equal(config.newTasksPaused, false);
  assert.equal(config.feeBps, 50);
  assert.equal(await poster.decimals(), 6);
  assert.equal(await rpc.readContract({ address: escrow, abi: sicEscrowAbi, functionName: "usdc" }), usdc);
  if (base) {
    for (const address of [poster.account, worker.account]) {
      assert(!Object.values(ANVIL).some(a => getAddress(a.address) === address));
      assert(await rpc.getBalance({ address }) > 0n);
    }
  }
  console.log("chain", chain, "escrow", escrow, "token", usdc);
  console.log("poster", poster.account, "worker", worker.account);

  async function task(timeout) {
    const atomic = timeout || base;
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 86400);
    trace("checking available USDC and zero initial allowance");
    assert(await poster.balanceOf(poster.account) >= amount);
    assert.equal(await poster.allowanceOf(poster.account), 0n);
    const start = await rpc.getBlockNumber();
    trace("funding");
    const posted = atomic
      ? await poster.postAndAssign(amount, deadline, spec, worker.account)
      : await poster.postTask(amount, deadline, spec);
    const id = posted.taskId;
    console.log("task", String(id), "funded", posted.hash);
    async function check(tx, status, event) {
      trace("verifying " + event);
      const receipt = await rpc.getTransactionReceipt({ hash: tx.hash });
      assert.equal(receipt.status, "success");
      const logs = receipt.logs.filter(l => getAddress(l.address) === escrow);
      const entries = parseEventLogs({ abi: sicEscrowAbi, eventName: event, logs });
      assert.equal(entries.length, 1);
      assert.equal(entries[0].args.taskId, id);
      const record = await poster.readTask(id);
      assert.equal(record.statusName, status);
      assert.equal(record.poster, poster.account);
      assert.equal(record.worker, status === "Open" ? zeroAddress : worker.account);
      assert.equal(record.specHash, hashPayload(spec));
      assert.equal(record.amount, status === "Accepted" ? 0n : amount);
      assert.equal(record.feeBpsSnapshot, 50);
      if (status === "Submitted" || status === "Accepted") assert.equal(record.resultHash, hashPayload(result));
      console.log(String(id), event, "->", status, tx.hash);
      return { receipt, record, args: entries[0].args };
    }
    const funded = await check(posted, atomic ? "Assigned" : "Open", atomic ? "TaskAssigned" : "TaskPosted");
    if (!atomic) {
      trace("assigning");
      await check(await poster.assignWorker(id, worker.account), "Assigned", "TaskAssigned");
    }
    trace("submitting");
    const submitted = await check(await worker.submitResult(id, result), "Submitted", "ResultSubmitted");
    if (timeout) {
      assert(!base && chain === 31337);
      const end = submitted.record.submittedAt + config.reviewWindow;
      trace("local clock");
      await rpc.request({ method: "evm_setNextBlockTimestamp", params: [Number(end + 1n)] });
      await rpc.request({ method: "evm_mine", params: [] });
      assert((await rpc.getBlock()).timestamp > end);
      console.log("Anvil only: advanced past", String(config.reviewWindow), "seconds");
    }
    trace(timeout ? "finalizing" : "accepting");
    const settled = timeout ? await worker.finalizeTask(id) : await poster.acceptTask(id);
    const paid = await check(settled, "Accepted", timeout ? "TaskFinalized" : "TaskAccepted");

    // Read transfers from this transaction, even if the treasury handles unrelated payments.
    trace("matching transfers");
    const fee = amount * BigInt(paid.record.feeBpsSnapshot) / 10_000n;
    assert.equal(paid.args.fee, fee);
    assert.equal(paid.args.workerNet, amount - fee);
    function transfers(receipt) {
      const logs = receipt.logs.filter(l => getAddress(l.address) === usdc);
      return parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs })
        .map(({ args }) => [args.from, args.to, args.value]);
    }
    assert.deepEqual(transfers(funded.receipt), [[poster.account, escrow, amount]]);
    assert.deepEqual(transfers(paid.receipt), [
      [escrow, worker.account, amount - fee], [escrow, config.feeRecipient, fee],
    ]);
    console.log("USDC micros: locked", String(amount), "worker", String(amount - fee), "fee", String(fee));

    // The SDK approves internally and returns only the escrow transaction.
    trace("recovering SDK approval receipt");
    const approvals = await rpc.getContractEvents({
      address: usdc, abi: erc20Abi, eventName: "Approval",
      args: { owner: poster.account, spender: escrow },
      fromBlock: start + 1n, toBlock: funded.receipt.blockNumber,
    });
    const exact = approvals.filter(a => a.args.value === amount);
    assert.equal(exact.length, 1);
    assert.equal(await poster.allowanceOf(poster.account), 0n);
    console.log(String(id), "Approval", exact[0].transactionHash, "remaining allowance 0");
  }

  await task(false);
  if (!base) await task(true);
}
