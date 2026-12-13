import {load, money, states, endpoint, nodes} from './ledger.mjs'

const el = selector => document.querySelector(selector)
const rows = el('#rows'), status = el('#state'), modal = el('dialog'), rpc = el('#rpc')
const when = seconds => new Date(seconds*1000).toISOString().slice(0,19).replace('T',' ')
const short = a => a.slice(0,6)+'…'+a.slice(-4)
const link = (path, label) => `<a href="https://basescan.org/${path}" rel="noreferrer" target="_blank">${label} ↗</a>`
let snapshot, group = 'All', primary = nodes[0]
const groups = {
  'All': () => true,
  'Open': t => t.status === 'Open',
  'In progress': t => t.balance && t.status !== 'Open',
  'Closed': t => !t.balance
}
for (const name of states.slice(1)) status.add(new Option(name, name))
function relative(seconds) {
  const delta = seconds-snapshot.now
  if (!delta) return 'due now'
  for (const [size, unit] of [[86400,'d'],[3600,'h'],[60,'m'],[1,'s']]) {
    if (Math.abs(delta) >= size) {
      const s = Math.floor(Math.abs(delta)/size)+unit
      return delta>0 ? 'in '+s : s+' ago'
    }
  }
}
function totals() {
  const {tasks,escrow} = snapshot
  const closed = tasks.filter(t=>!t.balance)
  const sum = (items,key) => items.some(t=>t[key]==null) ? null : items.reduce((n,t)=>n+t[key],0n)
  const cells = [
    ['Funded',sum(tasks,'gross'), tasks.length+' tasks'],
    ['In escrow',escrow, tasks.length-closed.length+' active'],
    ['Paid to workers',sum(closed,'paid'), closed.filter(t=>t.paid).length+' payouts'],
    ['Fees',sum(closed,'fee'),'Refunded '+money(sum(closed,'refund'))]
  ]
  el('#metrics').innerHTML = cells.map(([title,amount,note])=>
    `<div><span>${title}</span><strong>${money(amount)} <small>USDC</small></strong>
       <span>${amount==null ? 'Partial history' : note}</span></div>`).join('')
}
function row(t) {
  const active = t.balance > 0n
  const pay = t.kind === 'TaskFinalized' ? 'Finalized' : t.kind === 'TaskAccepted' ? 'Direct' : ''
  const tx = (id, label) => id ? link('tx/'+id,label) : 'Unavailable'
  const address = a => a ? link('address/'+a,a) : 'Unassigned'
  const [day,time] = when(t.due).split(' ')
  const receipt = t.endTx ? tx(t.endTx,t.kind) : 'No matching receipt'
  const line = (k,v) => `<dt>${k}</dt><dd>${v}</dd>`
  const help = s => `<span class="hint">${s}</span>`
  return `<details class="${t.status}">
    <summary class="grid">
      <span class="id">#${t.id}</span>
      <span class="state"><b>${t.status}</b></span>
      <span class="fund">${help('Funded')}${money(t.gross)}<small>${money(t.balance)} in escrow</small></span>
      <span class="net">${help('Paid to worker')}${money(t.paid)}<small>${pay || (active ? 'Pending' : '')}</small></span>
      <span class="due">${help('Deadline · UTC')}${day}<small>${time} · ${relative(t.due)}</small></span>
      <span class="party">${help('Poster / worker')}${short(t.poster)}<small>${t.worker ? short(t.worker) : 'Unassigned'}</small></span>
      <span class="spec">${help('Spec hash')}${short(t.spec)}</span>
      <span class="arrow" aria-hidden="true"></span>
    </summary>
    <div class="info">
      <dl>
        ${line('Original post',tx(t.postTx,'TaskPosted')+' · '+when(t.start)+' UTC')}
        ${line('Settlement',active ? 'In escrow' : receipt)}
        ${t.endTx ? line('USDC split',`${money(t.paid)} to worker + ${money(t.fee)} fee + ${money(t.refund)} refund = ${money(t.gross)} funded`) : ''}
        ${line('Poster',address(t.poster))}
        ${line('Worker',address(t.worker))}
        ${line('Spec hash',t.spec)}
      </dl>
    </div>
  </details>`
}
function render() {
  const tasks = snapshot.tasks
  const matching = tasks.filter(groups[group]).filter(t=>!status.value || t.status===status.value)
  el('#groups').innerHTML = Object.entries(groups).map(([name,test]) =>
    `<button data-group="${name}" aria-pressed="${name===group}">${name} <span>${tasks.filter(test).length}</span></button>`
  ).join('')
  const headings = ['Task','Status','Funded','Worker net','Deadline · UTC','Poster / worker','Spec hash','']
  rows.innerHTML = matching.length ?
    `<div class="grid labels">${headings.map(t=>'<span>'+t+'</span>').join('')}</div>` + matching.map(row).join('') :
    '<p class="empty">No tasks match this filter at this block.</p>'
}

async function refresh() {
  el('#refresh').disabled = el('#config').disabled = true
  rows.setAttribute('aria-busy','true')
  el('#warn').hidden = true
  try {
    snapshot = await load(primary)
    const {tasks, height, now, url, fallback, release, logURL} = snapshot
    el('#asof').innerHTML = link('block/'+height,'Block '+height.toLocaleString('en-US'))+' · '+when(now)+' UTC'
    el('#version').textContent = release
    el('#source').textContent = (fallback ? 'Fallback · ' : '')+new URL(url).hostname+
      (logURL && url!==logURL ? ' · Logs via '+new URL(logURL).hostname : '')
    if (tasks.some(t=>!t.balance && !t.endTx)) {
      el('#warn').hidden = false
      el('#warn').textContent = 'Some settlement receipts are unavailable. Dashes indicate missing figures. Live balances are shown.'
    }
    totals()
    render()
  } catch {
    el('#warn').hidden = false
    el('#warn').textContent = 'Could not verify a fresh Base snapshot. '+(snapshot?'Showing the last successful block. ':'')+'Try another public RPC or refresh later.'
    if (!snapshot) {
      el('#asof').textContent = 'No verified block'
      rows.innerHTML = '<p class="empty">Task data unavailable</p>'
    }
  } finally {
    rows.setAttribute('aria-busy','false')
    el('#refresh').disabled = el('#config').disabled = false
  }
}
el('#groups').onclick = e => {
  const btn = e.target.closest('button')
  if (!btn) return
  group = btn.dataset.group
  status.value = ''
  render()
  el('#groups [aria-pressed=true]').focus()
}
status.onchange = () => { group='All'; if (snapshot) render() }
el('#refresh').onclick = refresh
el('#config').onclick = () => { rpc.value=primary; rpc.setCustomValidity(''); modal.showModal() }
el('#cancel').onclick = () => modal.close()
rpc.oninput = () => rpc.setCustomValidity('')
el('#reset').onclick = () => { rpc.value=nodes[0]; rpc.oninput() }
el('form').onsubmit = e => {
  e.preventDefault()
  try { primary=endpoint(rpc.value) }
  catch { rpc.setCustomValidity('Use a public HTTPS RPC without credentials, query or fragment.'); rpc.reportValidity(); return }
  modal.close()
  refresh()
}
refresh()
