import { inr } from './api';
import { startGroup } from './Group';

/** The live cart, drawn as a till receipt. The footer is the kernel's verdict on the cart as it stands. */
export function Receipt({ cart, user }: { cart: any; user: { diet: string; allergens: string[] } }) {
  const items: any[] = cart?.items ?? [];
  const bad = (cart?.issues ?? []).length > 0;
  return (
    <div className="receipt">
      <h3>{cart?.restaurant?.name ?? 'Your order'}</h3>
      <div className="sub">{cart?.restaurant ? (cart.restaurant.is_open ? 'open now' : 'CLOSED') : 'nothing yet'} · Twiggy Genie</div>
      {cart?.restaurant?.is_open && <div className="sub"><button className="link" onClick={() => startGroup(cart.restaurant.id)}>Order with friends</button></div>}
      <hr />
      {items.length === 0 && <div className="empty">Ask Genie for something<br />to start the receipt.</div>}
      {items.map((i) => (
        <div className="line" key={i.dish_id}>
          <span className="q">{i.quantity}×</span>
          <span className="t"><span className={`dot ${i.veg_type}`} />{i.name}
            <small>{i.dish_id}{i.allergens?.length ? ` · contains ${i.allergens.join(', ')}` : ' · no listed allergens'}</small></span>
          <span>{inr(i.line_total_inr)}</span>
        </div>
      ))}
      {items.length > 0 && (
        <>
          <hr />
          <div className="line"><span className="t">Delivery</span><span>{inr(cart.delivery_fee_inr ?? 0)}</span></div>
          <div className="line tot" key={cart.total_inr}><span className="t">TOTAL</span><span>{inr(cart.total_inr)}</span></div>
          <div className="line"><span className="t">Arrives in</span><span>~{cart.eta_minutes} min</span></div>
          {cart.over_default_budget && <div className="line"><span className="t" style={{ color: 'var(--amber)' }}>over your usual {inr(cart.default_budget_inr)}</span></div>}
          <div className={`proof ${bad ? 'bad' : ''}`}>
            {bad
              ? `✗ kernel flags: ${cart.issues.map((x: any) => x.problems.join('; ')).join(' | ')}`
              : `✓ checked in code against ${user.diet}${user.allergens.length ? ` · no ${user.allergens.join(', ')}` : ''}`}
          </div>
        </>
      )}
    </div>
  );
}
