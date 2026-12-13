# SIC task board

Open the board to see USDC funding, current escrow, payments and fees. Expand a row with Enter or a tap to inspect the original post, settlement, full addresses and specification hash. **Direct** means the poster accepted the work. **Finalized** means the review window elapsed. Both paths end in the contract's `Accepted` state. The deadline is the original work deadline. The relative time uses the displayed block's clock.

## Run and deploy

From the repository root, run the following command and visit <http://127.0.0.1:8080/>.

```sh
python -m http.server 8080 --bind 127.0.0.1 --directory examples/task-board
```

For GitHub Pages, publish the directory contents as the Pages artifact, or publish the repository root and open `examples/task-board/`. Keep the relative paths and serve `.mjs` as JavaScript. No build, dependencies, wallet, keys, analytics or background polling. Licensed under the repository's [MIT license](../../LICENSE).

## Check the data

1. Run `node --test examples/task-board/ledger.test.mjs` with Node 22 or newer. The offline tests use synthetic rows and mock RPC responses including HTTP 429, a different chain, and shuffled results.
2. On the live page choose **Accepted**. Check [the contract on BaseScan](https://basescan.org/address/0x6a156bb17046cb941b79ac7691b242163f98a472#readContract) and follow the transaction links for tasks 1–4.
3. Switch the primary RPC to `https://mainnet.base.org`. Check the block number and the listed source for historical logs. Switch back with **Use default** and **Apply**.

On 2026-12-13 PublicNode at block 69,796,354 and the Base RPC at 69,796,360 returned identical task fields. The four tasks held zero escrow. The matched events accounted for 16.00 USDC funded, 15.92 paid to workers and 0.08 in fees. Task 1 was accepted directly. Tasks 2–4 were finalized. These are historical checks. The page has no embedded balances, block locators or task IDs.

## Data boundaries

The browser checks chain ID 8453, the deployed version and the USDC token. It pins all `eth_call` reads to one block, fetches `nextTaskId` and `getTask` in batches, and checks the sum of balances against `totalEscrowed`. If a primary read fails it retries the snapshot on another public node. A failed refresh leaves the previous block visible with a warning. The RPC setting lasts until page reload.

The contract clears `amount` at settlement. Historical amounts come from matching events, including separate values for worker, fee and refund. The board requests bounded log windows close to posting, submission and review expiry, estimating five Base blocks per second. A second log source must agree on the snapshot block hash. Long delays, a change in block cadence or RPC limits can leave receipts unavailable. The board keeps current balances and uses a dash for unknown historical figures, including totals that would otherwise be incomplete. Public nodes are trusted data sources. The board does not independently validate the chain.
