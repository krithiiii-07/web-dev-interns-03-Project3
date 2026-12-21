import { useEffect, useState } from 'react';
import { X, Minus, Plus, Trash2, ShoppingBag, ArrowRight, CheckCircle2 } from 'lucide-react';
import { apiRequest } from './api.js';

const money = n => new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR'}).format(Number(n)||0);
const initialAddress = {recipient_name:'',phone:'',address_line_1:'',address_line_2:'',city:'',state_region:'',postal_code:'',country_code:'IN',address_type:'both',is_default:false};

export default function CommercePanel({onClose,onNotice}) {
  const [cart,setCart] = useState([]);
  const [addresses,setAddresses] = useState([]);
  const [address,setAddress] = useState(initialAddress);
  const [selected,setSelected] = useState('');
  const [stage,setStage] = useState('cart');
  const [order,setOrder] = useState(null);
  const [payment,setPayment] = useState(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [couponCode,setCouponCode] = useState('');
  const [couponPreview,setCouponPreview] = useState(null);

  async function loadCart() {
    const r = await apiRequest('/cart');
    setCart(r.data.items || []);
  }

  async function loadAddresses() {
    const r = await apiRequest('/addresses');
    const list = (r.data || []).filter(a => ['shipping','both'].includes(a.address_type));
    setAddresses(list);
    if (!selected && list.length) setSelected(String(list[0].id));
  }

  useEffect(() => {
    loadCart().catch(e => setError(e.message));
    loadAddresses().catch(e => setError(e.message));
  }, []);

  async function changeQuantity(id,quantity) {
    try {
      setError('');
      await apiRequest(`/cart/items/${id}`,{method:'PATCH',body:JSON.stringify({quantity})});
      await loadCart();
    } catch(e) { setError(e.message); }
  }

  async function removeItem(id) {
    try {
      await apiRequest(`/cart/items/${id}`,{method:'DELETE'});
      await loadCart();
    } catch(e) { setError(e.message); }
  }

  async function saveAddress(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await apiRequest('/addresses',{method:'POST',body:JSON.stringify(address)});
      await loadAddresses();
      setSelected(String(r.data.id));
      setAddress(initialAddress);
      onNotice('Delivery address saved.');
    } catch(e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function applyCoupon() {
    if (!couponCode.trim()) return setError('Enter a coupon code.');
    setBusy(true);
    setError('');
    try {
      const r = await apiRequest('/store/coupons/validate',{
        method:'POST',
        body:JSON.stringify({
          code:couponCode.trim().toUpperCase(),
          subtotalMinorUnits:Math.round(total*100)
        })
      });
      setCouponPreview(r.data);
      setCouponCode(r.data.code);
    } catch(e) {
      setCouponPreview(null);
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function checkout() {
    if (!selected) return setError('Please add or select a delivery address.');
    setBusy(true);
    setError('');
    try {
      const r = await apiRequest('/orders/checkout',{method:'POST',body:JSON.stringify({shippingAddressId:Number(selected),couponCode:couponCode.trim().toUpperCase() || undefined})});
      setOrder(r.data);
      setStage('payment');
      await startPayment(r.data.orderId);
    } catch(e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function startPayment(orderId) {
    const r = await apiRequest('/payments/initiate',{method:'POST',body:JSON.stringify({orderId})});
    setPayment(r.data);
  }

  async function confirmPayment(status) {
    if (!payment) return;
    setBusy(true);
    setError('');
    try {
      await apiRequest('/payments/mock-confirm',{method:'POST',body:JSON.stringify({
        paymentAttemptId:payment.paymentAttemptId || payment.id,
        eventId:`qveto-${crypto.randomUUID()}`,
        status
      })});
      const [p,o] = await Promise.all([
        apiRequest(`/payments/${order.orderId}`),
        apiRequest(`/orders/${order.orderId}`)
      ]);
      const latest = p.data?.[0];
      setPayment(latest || payment);
      setOrder(o.data);
      setStage('result');
    } catch(e) { setError(e.message); }
    finally { setBusy(false); }
  }

  async function retryPayment() {
    setBusy(true);
    setError('');
    try {
      await startPayment(order.orderId);
      setStage('payment');
    } catch(e) { setError(e.message); }
    finally { setBusy(false); }
  }

  const count = cart.reduce((sum,item)=>sum+Number(item.quantity),0);
  const total = cart.reduce((sum,item)=>sum+Number(item.price)*Number(item.quantity),0);

  return <div className="commerce-backdrop" onMouseDown={e=>e.target===e.currentTarget&&onClose()}>
    <section className="commerce-panel" role="dialog" aria-modal="true" aria-label="Shopping cart and checkout">
      <header className="commerce-heading">
        <div><span className="eyebrow">QVETO COMMERCE</span><h2>{stage==='cart'?'Your bag':stage==='address'?'Delivery details':stage==='payment'?'Payment':'Order update'}</h2></div>
        <button className="icon-button" onClick={onClose} aria-label="Close"><X/></button>
      </header>

      {error && <p className="commerce-error" role="alert">{error}</p>}

      {stage==='cart' && <>
        {!cart.length ? <div className="commerce-empty"><ShoppingBag size={35}/><h3>Your bag is waiting.</h3><p>Add something lovely from the collection.</p></div> :
        <div className="commerce-items">{cart.map(item=><article className="commerce-item" key={item.product_id}>
          {item.image_url ? <img src={item.image_url} alt={item.name}/> : <div className="commerce-placeholder"><ShoppingBag/></div>}
          <div className="commerce-item-info"><strong>{item.name}</strong><span>{money(item.price)}</span>
            <div className="commerce-quantity">
              <button disabled={item.quantity<=1} onClick={()=>changeQuantity(item.product_id,item.quantity-1)} aria-label="Decrease quantity"><Minus size={14}/></button>
              <span>{item.quantity}</span>
              <button disabled={item.quantity>=99||item.quantity>=item.stock_quantity} onClick={()=>changeQuantity(item.product_id,item.quantity+1)} aria-label="Increase quantity"><Plus size={14}/></button>
              <button className="commerce-remove" onClick={()=>removeItem(item.product_id)} aria-label="Remove item"><Trash2 size={15}/></button>
            </div>
          </div>
          <strong>{money(Number(item.price)*item.quantity)}</strong>
        </article>)}</div>}
        {cart.length>0 && <div className="commerce-bottom"><div className="commerce-total"><span>Estimated subtotal</span><strong>{money(total)}</strong></div><button className="primary-button full-button" onClick={()=>setStage('address')}>Continue to checkout <ArrowRight size={17}/></button></div>}
      </>}

      {stage==='address' && <>
        <div className="commerce-address-list"><h3>Choose delivery address</h3>
          {addresses.map(a=><label className="commerce-address" key={a.id}><input type="radio" name="delivery" checked={selected===String(a.id)} onChange={()=>setSelected(String(a.id))}/><span><strong>{a.recipient_name}</strong><br/>{a.address_line_1}, {a.city}, {a.state_region} - {a.postal_code}<br/>{a.phone}</span></label>)}
          {!addresses.length && <p>No saved delivery addresses yet.</p>}
        </div>
        <div className="commerce-address-form">
          <h3>Have a coupon?</h3>
          <div className="commerce-form-grid">
            <input
              placeholder="Enter coupon code"
              value={couponCode}
              disabled={busy}
              onChange={e=>{
                setCouponCode(e.target.value.toUpperCase());
                setCouponPreview(null);
              }}
            />
            <button className="text-action" type="button" disabled={busy} onClick={applyCoupon}>
              {busy ? 'Checking...' : 'Apply coupon'}
            </button>
          </div>
          {couponPreview && <>
            <p>Discount: <strong>{money(couponPreview.discountMinorUnits/100)}</strong></p>
            <p>Estimated total: <strong>{money(couponPreview.totalMinorUnits/100)}</strong></p>
          </>}
        </div>

        <form className="commerce-address-form" onSubmit={saveAddress}>
          <h3>Add a delivery address</h3>
          <div className="commerce-form-grid">
            <input placeholder="Recipient name" required minLength="2" value={address.recipient_name} onChange={e=>setAddress({...address,recipient_name:e.target.value})}/>
            <input placeholder="Phone number" required value={address.phone} onChange={e=>setAddress({...address,phone:e.target.value})}/>
            <input placeholder="Address line 1" required value={address.address_line_1} onChange={e=>setAddress({...address,address_line_1:e.target.value})}/>
            <input placeholder="Address line 2 (optional)" value={address.address_line_2} onChange={e=>setAddress({...address,address_line_2:e.target.value})}/>
            <input placeholder="City" required value={address.city} onChange={e=>setAddress({...address,city:e.target.value})}/>
            <input placeholder="State" required value={address.state_region} onChange={e=>setAddress({...address,state_region:e.target.value})}/>
            <input placeholder="Postal code" required value={address.postal_code} onChange={e=>setAddress({...address,postal_code:e.target.value})}/>
          </div>
          <button className="text-action" disabled={busy} type="submit">+ Save address</button>
        </form>
        <div className="commerce-bottom"><button className="primary-button full-button" disabled={busy||!selected} onClick={checkout}>{busy?'Creating order...':'Place order and continue to payment'} <ArrowRight size={17}/></button></div>
      </>}

      {stage==='payment' && <div className="commerce-result">
        <span className="eyebrow">DEVELOPMENT SANDBOX</span><h3>Mock payment</h3>
        <p>Order {order?.orderNumber}</p>
        <div className="commerce-total"><span>Amount due</span><strong>{money((order?.totalMinorUnits||0)/100)}</strong></div>
        <p className="commerce-disclaimer">This is a simulated payment. No real money or card details are used.</p>
        <button className="primary-button full-button" disabled={busy} onClick={()=>confirmPayment('succeeded')}>{busy?'Processing...':'Simulate successful payment'}</button>
        <button className="commerce-fail-button" disabled={busy} onClick={()=>confirmPayment('failed')}>Simulate failed payment</button>
      </div>}

      {stage==='result' && <div className="commerce-result">
        {order?.payment_status==='paid' ? <><CheckCircle2 size={48}/><h3>Order confirmed!</h3><p>Your payment was successful.</p></> :
        <><h3>Payment unsuccessful</h3><p>Your order is saved, but payment has not completed. You can retry without creating another order.</p><button className="primary-button full-button" disabled={busy} onClick={retryPayment}>Retry payment <ArrowRight size={17}/></button></>}
        <p>Order: {order?.order_number || order?.orderNumber}</p>
        <strong>{money(Number(order?.total_minor_units ?? order?.totalMinorUnits ?? 0)/100)}</strong>
        <button className="text-action" onClick={onClose}>Return to shop</button>
      </div>}
    </section>
  </div>;
}

