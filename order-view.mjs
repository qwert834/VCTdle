export const orderStyle = `
#upcoming{scroll-margin-top:12px}
#upcoming button,#upcoming select{font:inherit;color:white;background:#293947;border:1px solid #425260;padding:9px 14px;cursor:pointer;max-width:100%;min-height:42px}
#upcoming button:hover:enabled{border-color:#52e2ca}
#upcoming button:disabled{opacity:.45;cursor:default}
#upcoming .primary{background:#52e2ca;color:#0b1218;border-color:transparent;font-weight:bold}
#upcoming .tools{position:sticky;top:0;z-index:2;background:#16212b;padding:10px 0;border-bottom:1px solid #425260}
.tools>div{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
#upcoming select{flex:1;min-width:140px;width:0}
.tools output{color:#9cded6;display:block;margin-top:6px;font-size:14px}
.cards .moves,.cards .handle,.cards .prediction{display:none}
#upcoming.editing .prediction{display:block;flex:none;width:145px;margin-left:auto}
.editing .handle{display:block}
.editing .cards{display:flex;flex-direction:column;gap:6px;margin-top:10px}
.editing .card{display:flex;align-items:center;background:#0e1820;border:1px solid #344654;border-left:3px solid #536778;min-height:74px;gap:12px;padding:8px}
.editing .card.moving{outline:2px solid #52e2ca;background:#204549}
.editing .card .still,.editing .card .body> :is(p,nav,.stats),.editing .who small{display:none}
.editing .card .body{display:flex;align-items:center;flex:1;padding:0;gap:12px;min-width:0}
.editing .card .line{width:210px;flex-shrink:0}
.editing .card .line small{color:#d5e2ef;font-size:15px}
.editing .who{margin:0;min-width:0}
.editing .who div{min-width:0}
.editing .who strong{font-size:22px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.editing .moves{display:flex;gap:4px}
#upcoming .moves button{font-size:21px;width:44px;padding:0}
#upcoming .moves .swap{font-size:15px;width:76px}
#upcoming .moves .swap[aria-pressed=true]{background:#52e2ca;color:#0b1218;border-color:transparent;font-weight:bold}
#upcoming.swapping .card:not(.picked) .swap{border-color:#52e2ca}
.editing .card.picked{outline:2px solid #52e2ca}
#upcoming .handle{cursor:grab;touch-action:none;user-select:none;font-size:24px;color:#9bb4c4;padding:8px;letter-spacing:-4px;width:40px;text-align:center}
@media(max-width:800px){
#upcoming.editing .prediction{width:100%;max-width:145px;min-width:0;margin:3px 0 0;padding:5px;font-size:14px;min-height:36px}
.editing .card{gap:4px;padding:6px 3px}
.editing .card .body{flex-direction:column;align-items:start;gap:0}
.editing .card .line{width:auto}
.editing .card .line small{font-size:12px}
.editing .card .rank,.editing .who img{display:none}
.editing .who{max-width:100%}
.editing .who strong{font-size:18px}
.editing .moves{flex-wrap:wrap;width:92px;flex-shrink:0}
#upcoming .moves .swap{width:100%;min-height:36px;padding:4px}
#upcoming .tools select{flex-basis:100%}
#upcoming .tools button{flex:auto;font-size:14px;padding:8px}
}
`;

export function orderTools(editor, nonce) {
  const config = JSON.stringify(editor).replaceAll("<","\\u003c");
  return `<div class="tools" hidden>
    <div><button class="primary" id="save-order" disabled>Save changes</button>
    <button id="discard-order">Discard changes</button>
    <select id="previous" aria-label="Preview a previous schedule"><option value="">Schedule history</option></select></div>
    <output aria-live="polite"></output>
  </div>
  <script nonce="${nonce}">(${initOrder})(${config})</script>`;
}

const initOrder = String.raw`function initOrder({ history, revision, slots, ranks, iconBase }) {
  const root = document.querySelector("#upcoming");
  const list = root.querySelector(".cards");
  const tools = root.querySelector(".tools");
  list.before(tools);
  const edit = root.querySelector("#edit-order"), save = tools.querySelector("#save-order");
  const discard = tools.querySelector("#discard-order"), previous = tools.querySelector("select");
  const status = tools.querySelector("output");
  const original = Array.from(list.children);
  const labels = original.map(c => c.querySelector(".line small").textContent);
  const ids = history[0].order;
  const selectors = new Map();
  function showRank(card, value) {
    const icon = document.createElement(value ? "img" : "span");
    icon.className = "rank";
    if (value) {
      icon.src = iconBase + "/" + Math.min(3*ranks.indexOf(value)+5,27) + "/largeicon.png";
      icon.alt = icon.title = value;
    } else icon.textContent = "Unrated";
    card.querySelector(".rank").replaceWith(icon);
  }
  const order = () => Array.from(list.children, c => ids[original.indexOf(c)]);
  let busy = false, moving = null, picked = null;
  const nameOf = card => card.querySelector("strong").textContent;
  function refresh(message) {
    let changed = 0;
    root.classList.toggle("swapping", !!picked);
    Array.from(list.children).forEach((c,i) => {
      c.querySelector(".line small").textContent = labels[i];
      const id = ids[original.indexOf(c)];
      const select = selectors.get(id);
      select.disabled = busy;
      const dirty = c !== original[i] || (select.value || null) !== history[0].predictions[id];
      if (dirty) changed++;
      const buttons = c.querySelectorAll("button");
      buttons[0].disabled = busy || !i;
      buttons[1].disabled = busy || i === ids.length-1;
      buttons[2].disabled = busy || ids.length < 2;
      buttons[2].textContent = c === picked ? "Cancel" : "Swap";
      buttons[2].setAttribute("aria-pressed", c === picked);
      buttons[2].setAttribute("aria-label", c === picked ? "Cancel swapping " + nameOf(c) :
        "Swap " + nameOf(c) + " with " + (picked ? nameOf(picked) : "another puzzle"));
      c.classList.toggle("picked", c === picked);
    });
    save.disabled = busy || !changed;
    discard.disabled = previous.disabled = busy;
    status.textContent = message || (picked ? "Choose Swap on another puzzle to trade dates with " + nameOf(picked) + "." : changed ? changed + (changed === 1 ? " puzzle changed" : " puzzles changed") + " · Preview only until saved." : "Drag to reorder, swap two puzzles or choose a predicted rank.");
  }
  function move(card, index) {
    const from = Array.from(list.children).indexOf(card);
    const target = list.children[index];
    if (!target || from === index || busy) return;
    if (from < index) target.after(card);
    else target.before(card);
    previous.value = "";
    refresh();
  }
  // The first press picks a puzzle and the second trades places with it. Pressing the same one again cancels.
  function swap(card) {
    if (busy || moving) return;
    const other = picked;
    picked = other ? null : card;
    if (!other || other === card) return refresh();
    const place = document.createComment("");
    other.replaceWith(place);
    card.replaceWith(other);
    place.replaceWith(card);
    previous.value = "";
    refresh();
    status.textContent = "Swapped " + nameOf(other) + " and " + nameOf(card) + ". " + status.textContent;
    other.querySelector(".swap").focus({preventScroll:true});
  }
  original.forEach((card,i) => {
    const name = card.querySelector("strong").textContent;
    const select = document.createElement("select");
    select.className = "prediction";
    select.setAttribute("aria-label","Predicted rank for " + name);
    if (!history[0].predictions[ids[i]]) {
      const placeholder = new Option("Choose rank","");
      placeholder.disabled = true;
      select.add(placeholder);
    }
    ranks.forEach(rank => select.add(new Option(rank,rank)));
    select.value = history[0].predictions[ids[i]] || "";
    select.onchange = () => {
      previous.value = "";
      showRank(card,select.value);
      refresh();
    };
    selectors.set(ids[i],select);
    card.querySelector(".body").append(select);
    const handle = document.createElement("div");
    handle.className = "handle";
    handle.textContent = "⠿";
    handle.title = "Drag " + name;
    card.prepend(handle);
    const moves = document.createElement("div");
    moves.className = "moves";
    for (const step of [-1,1]) {
      const btn = document.createElement("button");
      btn.textContent = step < 0 ? "↑" : "↓";
      btn.setAttribute("aria-label","Move " + name + (step < 0 ? " earlier" : " later"));
      btn.onclick = () => {
        if (moving) return;
        picked = null;
        move(card, Array.from(list.children).indexOf(card) + step);
        (btn.disabled ? moves.querySelector("button:enabled") : btn)?.focus({preventScroll:true});
        card.scrollIntoView({block:"center",behavior:"instant"});
      };
      moves.append(btn);
    }
    const trade = document.createElement("button");
    trade.className = "swap";
    trade.onclick = () => swap(card);
    moves.append(trade);
    card.append(moves);
    handle.onpointerdown = e => {
      if (busy || moving || e.button !== 0) return;
      e.preventDefault();
      moving = card;
      picked = null;
      refresh();
      card.classList.add("moving");
      // Capture on the stationary list so moving the card cannot lose capture.
      list.setPointerCapture(e.pointerId);
      let y = e.clientY, frame;
      const follow = () => {
        const top = tools.getBoundingClientRect().bottom;
        if (y < top + 22) window.scrollBy(0,-10);
        else if (y > innerHeight - 44) window.scrollBy(0,10);
        const rows = Array.from(list.children);
        const index = rows.findIndex(row => row.getBoundingClientRect().bottom >= y);
        move(card, index < 0 ? rows.length-1 : index);
        frame = requestAnimationFrame(follow);
      };
      list.onpointermove = event => { if (event.pointerId === e.pointerId) y = event.clientY; };
      list.onlostpointercapture = () => {
        cancelAnimationFrame(frame);
        card.classList.remove("moving");
        moving = null;
        list.onpointermove = list.onlostpointercapture = null;
      };
      follow();
    };
  });
  history.forEach((entry,i) => previous.add(new Option(entry.label,i)));
  function restore(entry) {
    picked = null;
    list.replaceChildren(...entry.order.map(id => original[ids.indexOf(id)]));
    selectors.forEach((select,id) => {
      select.value = entry.predictions[id] || history[0].predictions[id] || "";
      showRank(original[ids.indexOf(id)],select.value);
    });
    refresh();
  }
  previous.onchange = () => {
    if (previous.value === "") return;
    restore(history[previous.value]);
  };
  root.addEventListener("keydown", e => {
    if (e.key !== "Escape" || !picked) return;
    picked = null;
    refresh();
  });
  edit.onclick = () => {
    root.classList.add("editing");
    tools.hidden = false;
    edit.hidden = true;
    refresh();
  };
  discard.onclick = () => {
    previous.value = "";
    restore(history[0]);
    root.classList.remove("editing");
    tools.hidden = true;
    edit.hidden = false;
    edit.focus();
  };
  save.onclick = async () => {
    if (busy || moving) return;
    picked = null;
    busy = true;
    refresh("Saving…");
    try {
      const predictions = Object.fromEntries(Array.from(selectors, ([id,select]) => [id,select.value]).filter(([,rank]) => rank));
      const response = await fetch("/analytics", {method:"POST", redirect:"error",
        headers:{"Content-Type":"application/json"}, body:JSON.stringify({revision, slots, order:order(), predictions})});
      if (!response.ok) throw new Error(({403:"Sign in to analytics again.",409:"Schedule changed. Reload to get the latest order.",429:"Too many attempts. Try again in a minute."})[response.status] || "Could not save. Reload to check the order.");
      const result = await response.json();
      status.textContent = result.message;
      window.history.replaceState(null, "", "#upcoming");
      location.reload();
    } catch (error) {
      busy = false;
      refresh(error instanceof TypeError ? "Save unconfirmed. Reload to check the order." : error.message);
    }
  };
}`;
