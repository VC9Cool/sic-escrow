# One submission, two ways to settle

The sender can accept a submitted task immediately. Alternatively, anyone can finalize a submitted task after the review window expires. Both paths end at `Accepted`. The first settlement closes the task. This demo uses **two local tasks** and checks the actual event for each ending.

## Local run

Use Node 22.18+ or Node 24, Git and Foundry (`anvil` and `forge` on PATH). Start at the repository root. On a fresh clone install the dependencies pinned by this repo once.

```sh
git clone -q --depth 1 -b v1.11.0 https://github.com/foundry-rs/forge-std.git lib/forge-std
git clone -q --depth 1 -b v5.3.0 https://github.com/OpenZeppelin/openzeppelin-contracts.git lib/openzeppelin-contracts
npm ci --prefix sdk --ignore-scripts
```

Print the offline plan without loading credentials or contacting a node.

```sh
node examples/agent-demo/demo.mjs
```

Run the complete local test in one command.

```sh
node examples/agent-demo/demo.mjs --write
```

The runner starts its own loopback Anvil, checks chain 31337, uses `script/DeployLocal.s.sol` to deploy MockUSDC and the escrow, and closes its node when done. Only the repo's public Anvil fixtures are used. The poster also deploys locally. Forge may download solc 0.8.26 on the first run. The two agents use distinct signing accounts through `sdk/src/client.ts`.

| Task | Sequence | Evidence |
| --- | --- | --- |
| 1 | Post → assign → submit → accept | Open → Assigned → Submitted → Accepted, with TaskAccepted |
| 2 | Post and assign atomically → submit → advance local time → finalize | Assigned → Submitted → Accepted, with TaskFinalized |

The worker answers a small arithmetic task. The runner checks the poster, worker, spec and result hashes, fee snapshot and status against the contract. It verifies the USDC transfers in each transaction so concurrent payments to the treasury do not affect the check. Each task locks 20,000 micro-USDC. At 50 basis points the worker gets 19,900 and the treasury gets 100. A settled task holds zero. Look for both approval hashes, zero remaining allowances and a final `PASS`. The SDK issues the approval internally. The runner retrieves its event after settlement.

## Optional Base mainnet run

This costs real USDC and ETH. SIC v0.3 is unaudited. Use only dedicated, low-balance accounts you control. Never fund the public Anvil accounts. The two accounts need ETH for gas. The poster needs at least 0.02 native USDC and zero existing allowance to this escrow. The Base path pins chain 8453 and the addresses in [the quickstart](../../docs/AGENT_QUICKSTART.md).

Preview the Base plan without signing.

```sh
SIC_MAINNET=true node examples/agent-demo/demo.mjs --base
```

For an authorized run, inject `SIC_POSTER_KEY` and `SIC_WORKER_KEY` through your secret manager as distinct 0x-prefixed keys. Keep secrets out of shell history, source, logs and PRs. Set `SIC_MAINNET=true` in that process and use the following command.

```sh
node examples/agent-demo/demo.mjs --base --write
```

Only the atomic assignment and immediate acceptance path runs on Base. It spends 0.02 USDC from the poster, transfers 0.0199 USDC to the worker, and pays 0.0001 USDC in fees at 50 bps, plus gas. Save the hashes for approval, post-and-assign, submission and acceptance. Check each receipt at `https://basescan.org/tx/<hash>`. Time travel is local only.

A failed check exits nonzero. Transactions already confirmed persist. Before retrying, inspect the printed task number, wallet activity, approval and receipts. If the SDK failed between approval and funding, check for a remaining allowance. If funding succeeded, finish the existing task instead of posting a duplicate.

MIT licensed under the [repository license](../../LICENSE).
