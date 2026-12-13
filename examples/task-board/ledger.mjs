// MIT. SICEscrow v0.3.0, src/SICEscrow.sol. The only data source is a Base RPC.
export const contract = '0x6a156bb17046cb941b79ac7691b242163f98a472'
export const nodes = ['https://base-rpc.publicnode.com', 'https://mainnet.base.org']
export const states = ['None', 'Open', 'Assigned', 'Submitted', 'Disputed', 'Accepted', 'Refunded', 'Resolved', 'Cancelled']
const token = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
const posted = '0x07de8ee6900cae3cc430b65d983b76e725019e9352ace666ad09cfbafe5c0c96'
const events = {
  '0x47d03e85dde0d36e332c724240e4535e12d93354a8b9d5dd8086d790405bcaeb': 'TaskAccepted',
  '0xa872bbf110cdadbd1aafd92f17e9d3d92608b2519a3a669259b046ee74d9ab70': 'TaskFinalized',
  '0xde66ed077e4f6341006bd3226d98f7762e924e96ec386f177eb4c73601969b32': 'DisputeResolved',
  '0x098446306d18a8ba797caf5ad3be836bc7fadb0fa82d207e934992497bdeaf61': 'TaskRefunded',
  '0x06f63d695245e4cf8f0b7aae0b8da95876a4b173ba8d0d4466cc83c357dda3a8': 'TaskCancelled'
}
const allowed = {Accepted:['TaskAccepted','TaskFinalized'], Resolved:['DisputeResolved'],
  Refunded:['TaskRefunded'], Cancelled:['TaskCancelled']}
const hex = n => '0x' + n.toString(16)
const word = n => '0x' + n.toString(16).padStart(64, '0')
const address = w => '0x' + w.slice(-40)
function expect(ok, message='Invalid response from RPC') {
  if (!ok) throw new Error(message)
}
function words(data, n) {
  expect(/^0x[\da-f]+$/i.test(data) && data.length === 2+64*n)
  return data.slice(2).toLowerCase().match(/.{64}/g).map(w => '0x'+w)
}
export function money(n) {
  if (n == null) return '—'
  const cents = String(n % 1000000n).padStart(6, '0').replace(/0+$/, '').padEnd(2, '0')
  return String(n/1000000n) + '.' + cents
}
export function decode(data, id) {
  const w = words(data, 11)
  const status = states[Number(w[7])]
  const balance = BigInt(w[2])
  expect(status && status !== 'None' && (allowed[status] ? balance === 0n : balance > 0n), 'Invalid task #'+id)
  return {id, status, balance, gross:balance || null, poster:address(w[0]),
    worker:BigInt(w[1]) ? address(w[1]) : null, due:Number(w[3]), start:Number(w[4]),
    submitted:Number(w[5]), bps:BigInt(w[6]), spec:w[8]}
}

// A closed task has amount=0. Match historical events to the actual storage
// fields. A missing event is unknown, never evidence of a zero-dollar task.
export function reconcile(task, logs, height) {
  const found = {}
  for (const e of logs) {
    if (e.removed || e.address?.toLowerCase() !== contract || !(Number(e.blockNumber) <= height) ||
        e.topics?.[1] !== word(task.id) || !/^0x[\da-f]{64}$/i.test(e.transactionHash)) continue
    const kind = events[e.topics[0]]
    if (e.topics[0] === posted) {
      const [gross, due, spec, bps] = words(e.data, 4)
      if (address(e.topics[2]) === task.poster && Number(due) === task.due &&
          spec === task.spec && BigInt(bps) === task.bps && BigInt(gross) > 0n)
        Object.assign(found, {gross:BigInt(gross), postTx:e.transactionHash})
    } else if (allowed[task.status]?.includes(kind)) {
      let paid=0n, fee=0n, refund=0n
      if (task.status === 'Accepted') {
        if (address(e.topics[2]) !== task.worker) continue
        ;[paid, fee] = words(e.data, 2).map(BigInt)
      } else if (task.status === 'Resolved') {
        ;[, paid, refund, fee] = words(e.data, 4).map(BigInt)
      } else {
        if (address(e.topics[2]) !== task.poster) continue
        refund = BigInt(words(e.data, 1)[0])
      }
      Object.assign(found, {paid, fee, refund, kind, endTx:e.transactionHash})
    }
  }
  if (found.endTx) {
    const gross = found.paid + found.fee + found.refund
    if (!gross || found.gross != null && found.gross !== gross) return task
    found.gross = gross
  }
  return {...task, ...found}
}

export function endpoint(input) {
  const url = new URL(input)
  expect(url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash,
    'Enter a public HTTPS RPC without credentials or query parameters.')
  return url.href
}

// Batch IDs, not response order, bind each result to its task.
async function batch(url, calls) {
  const body = calls.map(([method, ...params], id) => ({jsonrpc:'2.0', id, method, params}))
  const response = await fetch(url, {method:'POST', headers:{'Content-Type':'application/json'},
    body:JSON.stringify(body), credentials:'omit', redirect:'error', referrerPolicy:'no-referrer',
    signal:AbortSignal.timeout(9000)})
  expect(response.ok, 'RPC returned HTTP '+response.status)
  const data = await response.json()
  expect(Array.isArray(data) && data.length === calls.length, 'RPC refused batch')
  const byId = new Map(data.map(item => [item.id,item]))
  return body.map(({id}) => {
    expect(byId.has(id), 'Incomplete RPC batch')
    return byId.get(id).result ?? null
  })
}
async function readSnapshot(url) {
  const [id, block] = await batch(url,[['eth_chainId'],['eth_getBlockByNumber','latest',false]])
  expect(Number(id) === 8453 && block?.hash && block?.number, 'Expected Base mainnet')
  const height = Number(block.number), now = Number(block.timestamp)
  const call = data => ['eth_call', {to:contract, data:'0x'+data}, block.number]
  const [version, asset, next, total, period] = await batch(url,
    ['ffa1ad74','3e413bee','fdc3d8d7','f9168231','9ca4218f'].map(call))
  const [offset, len, bytes] = words(version,3)
  const release = String.fromCharCode(...bytes.slice(2).match(/../g).map(h=>parseInt(h,16)).slice(0,Number(len)))
  expect(Number(offset) === 32 && release === 'SICEscrow-0.3.0' && address(words(asset,1)[0]) === token,
    'Unexpected contract version or token')
  const end = Number(words(next,1)[0]), review = Number(words(period,1)[0])
  const escrow = BigInt(words(total,1)[0])
  expect(end > 0 && end <= 10001, 'Unexpected task count')
  const tasks = []
  for (let first=1; first<end; first+=20) {
    const reads = Array.from({length:Math.min(20,end-first)}, (_,i) => call('1d65e77e'+word(first+i).slice(2)))
    const results = await batch(url,reads)
    tasks.push(...results.map((s,i) => decode(s,first+i)))
  }
  expect(tasks.reduce((s,t)=>s+t.balance,0n) === escrow, 'Escrow total did not reconcile')
  return {height, now, release, escrow, tasks:tasks.reverse(), review, url, hash:block.hash}
}

// On the current Base cadence a timestamp predicts a narrow block range.
// For older or delayed settlements keep the live row even without a matching log.
async function receipts(snapshot, url) {
  const {height, now, review, tasks} = snapshot
  const requests = []
  for (const t of tasks) {
    if (t.balance) continue
    const near = time => height - 5*(now-time)
    const range = (a,b,topics) => ['eth_getLogs', {address:contract, fromBlock:hex(Math.max(0,a)),
      toBlock:hex(Math.min(b,height)), topics:[topics,word(t.id)]}]
    requests.push(range(near(t.start)-10,near(t.start)+20,[posted,...Object.keys(events)]))
    if (t.submitted && t.submitted-t.start>4)
      requests.push(range(near(t.submitted)-10, near(t.submitted)+10000, Object.keys(events)))
    if (t.submitted && t.submitted+review<=now)
      requests.push(range(near(t.submitted+review)-10, near(t.submitted+review)+10000, Object.keys(events)))
  }
  const logs = new Map()
  for (let i=0; i<requests.length; i+=8) {
    const rows = await batch(url, requests.slice(i,i+8))
    for (const list of rows) if (Array.isArray(list)) for (const log of list) {
      const id = Number(log.topics?.[1])
      if (!logs.has(id)) logs.set(id,[])
      logs.get(id).push(log)
    }
    if (rows.every(r=>!r)) break
  }
  return tasks.map(t => reconcile(t,logs.get(t.id) || [],height))
}

export async function load(primary=nodes[0]) {
  let error
  const seen = new Set([endpoint(primary),...nodes.map(endpoint)])
  for (const url of seen) {
    try {
      const snapshot = await readSnapshot(url)
      snapshot.fallback = !!error
      if (snapshot.tasks.some(t=>!t.balance)) {
        for (const source of new Set([url,endpoint(nodes[0])])) {
          try {
            if (source !== url) {
              const [block] = await batch(source,[['eth_getBlockByNumber',hex(snapshot.height),false]])
              if (block?.hash !== snapshot.hash) continue
            }
            snapshot.tasks = await receipts(snapshot, source)
            snapshot.logURL = source
            if (snapshot.tasks.some(t=>t.postTx || t.endTx)) break
          } catch { /* Live rows remain usable if log access fails. */ }
        }
      }
      return snapshot
    } catch (e) { error = e }
  }
  throw error
}
