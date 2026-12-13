import {test} from 'node:test'
import assert from 'node:assert/strict'
import {contract, money, states, decode, endpoint, reconcile, load} from './ledger.mjs'

const word = n => BigInt(n).toString(16).padStart(64,'0')
const pack = (...args) => '0x'+args.map(word).join('')
const task = (status, balance=0n) => decode(pack(1,2,balance,220,110,180,50,status,333,0,0),9)
const event = (topic, who, data) => ({
  address:contract, data, transactionHash:pack(8), blockNumber:'0x12',
  topics:['0x'+topic,pack(9),pack(who)]
})
const post = event('07de8ee6900cae3cc430b65d983b76e725019e9352ace666ad09cfbafe5c0c96',1,pack(5000000,220,333,50))
const paid = event('a872bbf110cdadbd1aafd92f17e9d3d92608b2519a3a669259b046ee74d9ab70',2,pack(4975000,25000))

test('exact USDC down to one micro', () => {
  assert.deepEqual([null,0n,1n,1000000n,4975000n,123456789012345678n].map(money),
    ['—','0.00','0.000001','1.00','4.975','123456789012.345678'])
})
test('all contract statuses and unassigned worker', () => {
  for (let i=1; i<states.length; i++) assert.equal(task(i,i<5?10:0).status,states[i])
  assert.equal(decode(pack(1,0,500,12,8,0,50,1,0,0,0),1).worker,null)
  for (const i of [0,9,254]) assert.throws(()=>task(i))
  assert.throws(()=>decode('0x1234',5))
  assert.throws(()=>task(5,1000000n))
})
test('zero current balance does not erase a previous award', () => {
  const row = reconcile(task(5),[post,paid],18)
  assert.equal(row.gross,5000000n)
  assert.equal(row.balance,0n)
  assert.equal(row.paid,4975000n)
  assert.equal(row.fee,25000n)
  assert.equal(row.kind,'TaskFinalized')
})
test('no unverified, unrelated or contradictory figures', () => {
  const t = task(5)
  assert.equal(reconcile(t,[],19).gross,null)
  assert.equal(reconcile(t,[post],17).gross,null)
  for (const invalid of [{removed:true},{address:'0x0'},{topics:[post.topics[0],pack(7),pack(1)]},
      {data:pack(5000000,220,444,50)}]) {
    assert.equal(reconcile(t,[{...post,...invalid}],18).gross,null)
  }
  assert.equal(reconcile(t,[post,{...paid,data:pack(1,2)}],18).gross,null)
})
test('dispute receipts and refunds are not full worker payouts', () => {
  const split = event('de66ed077e4f6341006bd3226d98f7762e924e96ec386f177eb4c73601969b32',9,
    pack(4000,1990000,3000000,10000))
  const t = reconcile(task(7),[post,split],18)
  assert.deepEqual([t.paid,t.refund,t.fee],[1990000n,3000000n,10000n])
  const back = event('098446306d18a8ba797caf5ad3be836bc7fadb0fa82d207e934992497bdeaf61',1,pack(5000000))
  assert.equal(reconcile(task(6),[post,back],18).paid,0n)
  assert.equal(reconcile(task(5),[back],18).paid,undefined)
})
test('RPC URL excludes plaintext, userinfo and query strings', () => {
  for (const u of ['http://example.org','https://user@example.org','https://a.test/?x=1','file:///tmp'])
    assert.throws(()=>endpoint(u))
})
test('rate limit, wrong chain, then out-of-order pinned batches', async t => {
  let n=0
  t.mock.method(globalThis,'fetch',async (url,init)=>{
    if (++n===1) return new Response('',{status:429})
    const rows=JSON.parse(init.body).map(({id,method,params})=>{
      let result
      if (method==='eth_chainId') result=n===2?'0x1':'0x2105'
      else if (method==='eth_getBlockByNumber') result={hash:pack(200),number:'0x9',timestamp:'0xfa'}
      else {
        assert.equal(method,'eth_call')
        assert.equal(params[1],'0x9')
        const data=params[0].data
        result=({
          '0xffa1ad74':pack(32,15)+Buffer.from('SICEscrow-0.3.0').toString('hex').padEnd(64,'0'),
          '0x3e413bee':pack('0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'),
          '0xfdc3d8d7':pack(3), '0xf9168231':pack(700), '0x9ca4218f':pack(60)
        })[data] ?? pack(1,0,data.endsWith('1')?500:200,300,10,0,50,1,5,0,0)
      }
      return {id,result}
    })
    return Response.json(rows.reverse())
  })
  const s=await load('https://example.org')
  assert.equal(s.fallback,true)
  assert.equal(s.escrow,700n)
  assert.deepEqual(s.tasks.map(t=>[t.id,t.balance]),[[2,200n],[1,500n]])
  assert.equal(n,5)
})
