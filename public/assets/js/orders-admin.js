const $ = (selector, root = document) => root.querySelector(selector);
const app = $('#orders-app');
const login = $('#login-view');
const state = { csrf: '', offset: 0, limit: 25, total: 0, query: '', status: '' };
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const money = (value) => new Intl.NumberFormat('es-CO',{style:'currency',currency:'COP',maximumFractionDigits:0}).format(Number(value)||0);
let theme = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
const themeButton = $('#theme-toggle');
const paintTheme = () => { document.documentElement.dataset.theme = theme; themeButton.textContent = theme === 'dark' ? '☀ Tema claro' : '◐ Tema oscuro'; };
paintTheme();
themeButton.addEventListener('click',()=>{theme=theme==='dark'?'light':'dark';try{localStorage.setItem('alx.theme',theme)}catch{}paintTheme()});
function showNotice(message, kind, target = app.hidden ? $('#login-notice') : $('#app-notice')) { target.textContent = message || ''; target.className = 'notice' + (kind === 'error' ? ' error' : ''); target.hidden = !message; }
async function request(path, options = {}) { const response = await fetch(path,{credentials:'same-origin',...options}); const data=await response.json().catch(()=>({})); if(!response.ok) throw new Error(data.error||'Ocurrió un error. Intenta de nuevo.'); return data; }
function setAuthenticated(on) { login.hidden=on; app.hidden=!on; $('#logout').hidden=!on; }
async function loadOrders() {
  const params=new URLSearchParams({offset:String(state.offset),limit:String(state.limit),q:state.query,status:state.status});
  const data=await request('/api/admin/orders?'+params);
  state.total=data.total;
  $('#stat-total').textContent=Number(data.summary?.total||0).toLocaleString('es-CO');
  $('#stat-paid').textContent=Number(data.summary?.paid||0).toLocaleString('es-CO');
  $('#stat-pending').textContent=Number(data.summary?.pending||0).toLocaleString('es-CO');
  const paymentLabels={pendiente:'Pendiente de comprobante',pendiente_comprobante:'Falta comprobante',comprobante_enviado:'Comprobante por revisar',comprobante_rechazado:'Captura rechazada',pagado:'Pago confirmado',rechazado:'Pago rechazado',fallido:'Fallido',cancelado:'Cancelado',demo:'Prueba'};
  const options=[['pendiente','Por preparar'],['preparando','Preparando'],['enviado','Enviado'],['entregado','Entregado'],['cancelado','Cancelado']];
  $('#order-list').innerHTML=data.orders.map((order)=>{
    const customer=order.customer||{}, paymentStatus=order.payment?.status||order.status||'pendiente';
    const date=order.createdAt?new Date(order.createdAt).toLocaleString('es-CO',{dateStyle:'medium',timeStyle:'short'}):'Fecha no disponible';
    const fulfillment=order.fulfillmentStatus||'pendiente';
    const lines=(order.lines||[]).map((line)=>'<div class="item">'+(line.image?'<img src="'+escapeHtml(line.image)+'" alt="" loading="lazy">':'<span></span>')+'<span>'+escapeHtml(line.name||'Producto')+' <small>'+escapeHtml(line.variant||'')+' · x'+Number(line.qty||1)+'</small></span><strong>'+money(line.total||Number(line.unitPrice||0)*Number(line.qty||1))+'</strong></div>').join('');
    const phone=String(customer.phone||'').replace(/\D/g,''); const wa=phone.length===10?'57'+phone:phone;
    const msg=encodeURIComponent('Hola '+(customer.name||'')+', te contactamos por tu pedido '+order.id+'.');
    const proof=order.payment?.proofUrl?'<div class="proof"><span>Comprobante de pago</span><a href="'+escapeHtml(order.payment.proofUrl)+'" target="_blank" rel="noopener">Ver captura ↗</a></div>':'<div class="proof"><span>Comprobante</span><span class="pill">Aún no enviado</span></div>';
    const proofButtons=order.payment?.proofUrl&&paymentStatus!=='pagado'&&order.cancellationRequest?.status!=='solicitada'&&order.status!=='cancelado'?'<button class="button" data-payment="pagado" data-id="'+escapeHtml(order.id)+'">Confirmar pago</button><button class="button danger" data-payment="rechazado" data-id="'+escapeHtml(order.id)+'">Rechazar captura</button>':'';
    let cancelButtons='';
    if(order.cancellationRequest?.status==='solicitada') cancelButtons='<div class="actions"><button class="button primary" data-cancel-action="approve" data-id="'+escapeHtml(order.id)+'">Aprobar cancelación</button><button class="button danger" data-cancel-action="reject" data-id="'+escapeHtml(order.id)+'">Rechazar solicitud</button></div>';
    const refund=order.refund?.status==='pendiente'?'<div class="actions"><span class="pill alert">Reembolso pendiente · '+money(order.refund.amount)+'</span><button class="button" data-refund data-id="'+escapeHtml(order.id)+'" data-amount="'+Math.max(0,(Number(order.refund.amount)||0)-(Number(order.refund.refundedAmount)||0))+'">Registrar devolución</button></div>':order.refund?.status==='completado'?'<span class="pill good">Reembolso completo · '+money(order.refund.refundedAmount||order.refund.amount)+'</span>':'';
    const statusOpts=options.map(([value,label])=>'<option value="'+value+'" '+(fulfillment===value?'selected':'')+'>'+label+'</option>').join('');
    const customerInfo='<div class="customer"><strong>'+escapeHtml(customer.name||'Cliente')+'</strong><small>'+escapeHtml(customer.email||'')+'</small><small>'+escapeHtml(customer.phone||'')+' · '+escapeHtml([customer.address,customer.city].filter(Boolean).join(', '))+'</small></div>';
    return '<article class="order-card"><header class="order-head"><div><strong>'+escapeHtml(order.id)+'</strong><div class="order-meta">'+escapeHtml(date)+' · <span class="pill '+(paymentStatus==='pagado'?'good':paymentStatus==='cancelado'?'':'alert')+'">'+escapeHtml(paymentLabels[paymentStatus]||paymentStatus)+'</span></div></div><span class="order-total">'+money(order.total)+'</span></header><div class="order-grid"><section><h2 class="section-label">Productos</h2><div class="items">'+(lines||'<p class="customer">Sin detalle de productos</p>')+'</div><h2 class="section-label" style="margin-top:16px">Cliente y entrega</h2>'+customerInfo+'</section><aside class="order-side"><h2 class="section-label" style="margin:0">Pago y preparación</h2>'+proof+((proofButtons||cancelButtons||refund)?'<div class="actions">'+proofButtons+'</div>'+cancelButtons+refund:'')+'<label class="customer"><small>Estado de preparación</small><select data-status="'+escapeHtml(order.id)+'">'+statusOpts+'</select></label>'+(wa?'<a class="button" href="https://wa.me/'+wa+'?text='+msg+'" target="_blank" rel="noopener">Contactar por WhatsApp</a>':'')+'</aside></div><footer class="order-foot"><span>'+Number((order.lines||[]).reduce((n,line)=>n+Number(line.qty||0),0))+' unidad(es) · Envío '+money(order.shipping||0)+'</span><button class="button danger" data-delete="'+escapeHtml(order.id)+'">Borrar pedido</button></footer></article>';
  }).join('');
  $('#empty').hidden=data.orders.length>0;
  $('#order-list').hidden=data.orders.length===0;
  $('#page-label').textContent=state.total?(state.offset+1)+'–'+Math.min(state.offset+data.orders.length,state.total)+' de '+state.total+' pedidos':'0 pedidos';
  $('#previous').disabled=state.offset===0; $('#next').disabled=state.offset+state.limit>=state.total;
}
async function refreshWithNotice(message){await loadOrders();if(message)showNotice(message,'');}
async function open() {
  try {
    const session=await request('/api/admin/session');
    if(session.authenticated){state.csrf=session.csrf||'';setAuthenticated(true);await loadOrders();return}
    setAuthenticated(false);
    if(session.setupRequired) showNotice('La cuenta de administrador aún no está configurada. Configúrala primero en Gestión de tienda.','error');
  } catch(error){setAuthenticated(false);showNotice(error.message,'error')}
}
$('#login-form').addEventListener('submit',async(event)=>{
  event.preventDefault();showNotice('Validando acceso…','');
  try{const data=await request('/api/admin/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({identifier:$('#identifier').value.trim(),password:$('#password').value})});state.csrf=data.csrf;setAuthenticated(true);showNotice('');await loadOrders()}
  catch(error){showNotice(error.message,'error')}
});
$('#logout').addEventListener('click',async()=>{try{await request('/api/admin/logout',{method:'POST'})}catch{}$('#password').value='';setAuthenticated(false);});
$('#refresh').addEventListener('click',()=>loadOrders().then(()=>showNotice('Pedidos actualizados.','')).catch((error)=>showNotice(error.message,'error')));
$('#search').addEventListener('input',()=>{clearTimeout(window.orderSearchTimer);window.orderSearchTimer=setTimeout(()=>{state.query=$('#search').value.trim();state.offset=0;loadOrders().catch((error)=>showNotice(error.message,'error'))},250)});
$('#status-filter').addEventListener('change',()=>{state.status=$('#status-filter').value;state.offset=0;loadOrders().catch((error)=>showNotice(error.message,'error'))});
$('#clear-search').addEventListener('click',()=>{$('#search').value='';$('#status-filter').value='';state.query='';state.status='';state.offset=0;loadOrders().catch((error)=>showNotice(error.message,'error'))});
$('#previous').addEventListener('click',()=>{state.offset=Math.max(0,state.offset-state.limit);loadOrders().catch((error)=>showNotice(error.message,'error'))});
$('#next').addEventListener('click',()=>{state.offset+=state.limit;loadOrders().catch((error)=>showNotice(error.message,'error'))});
$('#delete-all').addEventListener('click',async()=>{
  if(!confirm('Se borrarán todos los pedidos y sus capturas de pago. ¿Deseas continuar?'))return;
  if(!confirm('Confirmación final: esta acción no se puede deshacer.'))return;
  const button=$('#delete-all');button.disabled=true;
  try{const result=await request('/api/admin/orders/all',{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({confirm:'DELETE_ALL_ORDERS',csrf:state.csrf})});state.offset=0;await loadOrders();showNotice('Se eliminaron '+Number(result.deleted||0).toLocaleString('es-CO')+' pedidos.','')}
  catch(error){showNotice(error.message,'error')}finally{button.disabled=false}
});
$('#order-list').addEventListener('click',async(event)=>{
  const del=event.target.closest('[data-delete]'), payment=event.target.closest('[data-payment]'), cancel=event.target.closest('[data-cancel-action]'), refund=event.target.closest('[data-refund]');
  if(del){const id=del.dataset.delete;if(!confirm('¿Borrar el pedido '+id+'? También se eliminará su captura de pago.'))return;del.disabled=true;try{const result=await request('/api/admin/orders/delete',{method:'DELETE',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,csrf:state.csrf})});await loadOrders();showNotice(result.cleanupWarning||'Pedido eliminado.','')}catch(error){showNotice(error.message,'error');del.disabled=false}return}
  if(payment){const id=payment.dataset.id,next=payment.dataset.payment;if(!confirm(next==='pagado'?'¿Confirmas que recibiste el pago del pedido '+id+'?':'¿Rechazas la captura del pedido '+id+'?'))return;payment.disabled=true;try{await request('/api/admin/orders/payment-status',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,paymentStatus:next,csrf:state.csrf})});await loadOrders();showNotice(next==='pagado'?'Pago confirmado.':'Captura rechazada.','')}catch(error){showNotice(error.message,'error');payment.disabled=false}return}
  if(cancel){const id=cancel.dataset.id,action=cancel.dataset.cancelAction;if(!confirm((action==='approve'?'¿Aprobar la cancelación':'¿Rechazar la solicitud')+' del pedido '+id+'?'))return;cancel.disabled=true;try{const result=await request('/api/admin/orders/cancellation',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,action,csrf:state.csrf})});await loadOrders();showNotice(result.refundRequired?'Cancelación aprobada; registra el reembolso cuando se haya hecho la devolución.':action==='approve'?'Pedido cancelado.':'Solicitud rechazada.','')}catch(error){showNotice(error.message,'error');cancel.disabled=false}return}
  if(refund){const id=refund.dataset.id,max=Number(refund.dataset.amount)||0;const amountText=prompt('Monto devuelto en pesos. Saldo pendiente: '+money(max),String(max));if(amountText===null)return;const amount=Number(String(amountText).replace(/[^0-9]/g,''));if(!amount||amount>max)return showNotice('Escribe un monto válido dentro del saldo pendiente.','error');const method=prompt('Medio usado para devolver el dinero (por ejemplo, transferencia):');if(!method?.trim())return;const reference=prompt('Número de referencia o comprobante del reembolso:');if(!reference?.trim())return;if(!confirm('¿Confirmas que ya realizaste esta devolución?'))return;refund.disabled=true;try{const result=await request('/api/admin/orders/refund',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,amount,method,reference,csrf:state.csrf})});await loadOrders();showNotice(result.remaining>0?'Devolución parcial. Saldo pendiente: '+money(result.remaining):'Reembolso completo registrado.','')}catch(error){showNotice(error.message,'error');refund.disabled=false}}
});
$('#order-list').addEventListener('change',async(event)=>{const select=event.target.closest('[data-status]');if(!select)return;select.disabled=true;try{await request('/api/admin/orders/status',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:select.dataset.status,fulfillmentStatus:select.value,csrf:state.csrf})});showNotice('Estado de preparación actualizado.','')}catch(error){showNotice(error.message,'error');await loadOrders()}finally{select.disabled=false}});
window.setInterval(()=>{if(!document.hidden&&!app.hidden)loadOrders().catch(()=>{})},60000);
open();
