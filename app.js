// 即売会 在庫（オフライン）
// 保存: IndexedDB / バックアップ: JSON / エクスポート: CSV
const DB_NAME = "sokubai_stock_db";
const DB_VER  = 1;
const STORES = { products:"products", moves:"moves", meta:"meta" };

let db;
let productsCache = [];
let cart = new Map(); // productId -> qty
let editingId = null;

const $ = (id)=>document.getElementById(id);

function yen(n){ return (n||0).toLocaleString("ja-JP"); }
function nowISO(){
  const d = new Date();
  const pad = (x)=>String(x).padStart(2,"0");
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
function todayKey(){
  const d = new Date();
  const pad = (x)=>String(x).padStart(2,"0");
  return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
}

function idbReq(req){
  return new Promise((resolve, reject)=>{
    req.onsuccess = ()=>resolve(req.result);
    req.onerror = ()=>reject(req.error);
  });
}
function tx(storeNames, mode="readonly"){
  return db.transaction(storeNames, mode);
}

async function openDB(){
  const req = indexedDB.open(DB_NAME, DB_VER);
  req.onupgradeneeded = (e)=>{
    const d = req.result;
    if(!d.objectStoreNames.contains(STORES.products)){
      const s = d.createObjectStore(STORES.products, { keyPath:"id", autoIncrement:true });
      s.createIndex("name", "name", { unique:false });
    }
    if(!d.objectStoreNames.contains(STORES.moves)){
      const s = d.createObjectStore(STORES.moves, { keyPath:"id", autoIncrement:true });
      s.createIndex("ts", "ts", { unique:false });
      s.createIndex("day", "day", { unique:false });
    }
    if(!d.objectStoreNames.contains(STORES.meta)){
      d.createObjectStore(STORES.meta, { keyPath:"key" });
    }
  };
  db = await idbReq(req);
}

async function getAllProducts(){
  const t = tx([STORES.products]);
  const s = t.objectStore(STORES.products);
  const rows = await idbReq(s.getAll());
  return rows.sort((a,b)=>a.id-b.id);
}
async function putProduct(p){
  const t = tx([STORES.products], "readwrite");
  const s = t.objectStore(STORES.products);
  const id = await idbReq(s.put(p));
  return id;
}
async function deleteProduct(id){
  const t = tx([STORES.products], "readwrite");
  const s = t.objectStore(STORES.products);
  await idbReq(s.delete(id));
}
async function addMove(m){
  const t = tx([STORES.moves], "readwrite");
  const s = t.objectStore(STORES.moves);
  await idbReq(s.add(m));
}
async function getMoves(limit=200){
  const t = tx([STORES.moves]);
  const s = t.objectStore(STORES.moves);
  const rows = await idbReq(s.getAll());
  rows.sort((a,b)=> b.ts.localeCompare(a.ts));
  return rows.slice(0, limit);
}
async function deleteMovesOfDay(day){
  const t = tx([STORES.moves], "readwrite");
  const s = t.objectStore(STORES.moves);
  const rows = await idbReq(s.getAll());
  for(const r of rows){
    if(r.day === day) await idbReq(s.delete(r.id));
  }
}

function setMsg(el, text, type){
  el.textContent = text || "";
  el.className = "msg" + (type ? ` ${type}` : "");
}

function filterByName(list, q){
  q = (q||"").trim().toLowerCase();
  if(!q) return list;
  return list.filter(p => (p.name||"").toLowerCase().includes(q) || (p.sku||"").toLowerCase().includes(q));
}

// ---------- Render ----------
function renderSellList(){
  const root = $("sellList");
  root.innerHTML = "";
  const q = $("searchSell").value;
  const list = filterByName(productsCache, q);

  for(const p of list){
    const qty = cart.get(p.id) || 0;
    const el = document.createElement("div");
    el.className = "item";
    el.innerHTML = `
      <div class="left">
        <div class="name">${escapeHtml(p.name)}</div>
        <div class="meta">在庫: <b>${p.stock}</b> / 価格: <b>${yen(p.price)}</b>円 ${p.sku?`/ ${escapeHtml(p.sku)}`:""}</div>
      </div>
      <div class="actions">
        <button class="btn" data-id="${p.id}" data-op="-">-</button>
        <div class="qty">${qty}</div>
        <button class="btn" data-id="${p.id}" data-op="+">+</button>
      </div>
    `;
    root.appendChild(el);
  }

  root.querySelectorAll("button").forEach(btn=>{
    btn.addEventListener("click", ()=>{
      const id = Number(btn.dataset.id);
      const op = btn.dataset.op;
      const p = productsCache.find(x=>x.id===id);
      if(!p) return;
      let q = cart.get(id) || 0;
      if(op === "+"){
        if(q + 1 > p.stock) return; // 在庫超え防止
        q++;
      }else{
        q = Math.max(0, q-1);
      }
      if(q===0) cart.delete(id); else cart.set(id, q);
      renderSellList();
      renderCart();
    });
  });
}

function renderCart(){
  const root = $("cartList");
  root.innerHTML = "";
  let total = 0;

  const items = Array.from(cart.entries())
    .map(([id, qty])=>({p: productsCache.find(x=>x.id===id), qty}))
    .filter(x=>x.p);

  if(items.length===0){
    root.innerHTML = `<div class="meta">カートは空です</div>`;
  }else{
    for(const it of items){
      const sub = (it.p.price||0) * it.qty;
      total += sub;
      const el = document.createElement("div");
      el.className = "cartRow";
      el.innerHTML = `
        <div>
          <div class="name">${escapeHtml(it.p.name)}</div>
          <div class="meta">${yen(it.p.price)}円 × ${it.qty}</div>
        </div>
        <div class="total">${yen(sub)}円</div>
      `;
      root.appendChild(el);
    }
  }
  $("totalPrice").textContent = yen(total);
}

function renderStockList(){
  const root = $("stockList");
  root.innerHTML = "";
  const q = $("searchStock").value;
  const list = filterByName(productsCache, q);

  for(const p of list){
    const el = document.createElement("div");
    el.className = "item";
    el.innerHTML = `
      <div class="left">
        <div class="name">${escapeHtml(p.name)}</div>
        <div class="meta">在庫: <b>${p.stock}</b> / 価格: <b>${yen(p.price)}</b>円 ${p.sku?`/ ${escapeHtml(p.sku)}`:""}</div>
      </div>
      <div class="actions">
        <button class="ghost" data-edit="${p.id}">編集</button>
      </div>
    `;
    root.appendChild(el);
  }

  root.querySelectorAll("button[data-edit]").forEach(btn=>{
    btn.addEventListener("click", ()=>{
      const id = Number(btn.dataset.edit);
      openModalForEdit(id);
    });
  });
}

function renderHistory(rows){
  const root = $("historyList");
  root.innerHTML = "";
  for(const r of rows){
    const el = document.createElement("div");
    el.className = "hitem";
    el.innerHTML = `
      <div class="h1">
        <div>${escapeHtml(r.ts)}</div>
        <div><b>${escapeHtml(r.type)}</b></div>
      </div>
      <div class="h2">${escapeHtml(r.name || "(不明)")}</div>
      <div class="meta">qty: <b>${r.qty}</b>${r.note?` / ${escapeHtml(r.note)}`:""}</div>
    `;
    root.appendChild(el);
  }
}

// ---------- Actions ----------
async function reloadAll(){
  productsCache = await getAllProducts();
  renderSellList();
  renderCart();
  renderStockList();
}

async function checkout(){
  const msg = $("sellMsg");
  setMsg(msg, "", "");

  if(cart.size===0){
    setMsg(msg, "カートが空です", "warn");
    return;
  }

  // 在庫チェック & 更新
  const items = Array.from(cart.entries()).map(([id, qty])=>({id, qty}));
  // いまのキャッシュでチェック（念のため最新を引き直し）
  const latest = await getAllProducts();
  const byId = new Map(latest.map(p=>[p.id,p]));

  for(const it of items){
    const p = byId.get(it.id);
    if(!p){ setMsg(msg, "商品が見つかりません", "err"); return; }
    if(p.stock < it.qty){
      setMsg(msg, `在庫不足: ${p.name}（在庫 ${p.stock}）`, "err");
      return;
    }
  }

  // まとめて反映（順次）
  for(const it of items){
    const p = byId.get(it.id);
    p.stock -= it.qty;
    await putProduct(p);
    await addMove({
      ts: nowISO(),
      day: todayKey(),
      type: "sale",
      productId: p.id,
      name: p.name,
      price: p.price,
      qty: it.qty,
      note: ""
    });
  }

  cart.clear();
  await reloadAll();
  renderCart();
  setMsg(msg, "販売を確定しました", "ok");
  await loadHistory();
}

async function loadHistory(){
  const rows = await getMoves(200);
  renderHistory(rows);
}

function openModalForNew(){
  editingId = null;
  $("modalTitle").textContent = "商品追加";
  $("mName").value = "";
  $("mPrice").value = "0";
  $("mStock").value = "0";
  $("mSku").value = "";
  $("btnDeleteProduct").style.display = "none";
  setMsg($("modalMsg"), "", "");
  $("modal").classList.remove("hidden");
}
function openModalForEdit(id){
  const p = productsCache.find(x=>x.id===id);
  if(!p) return;
  editingId = id;
  $("modalTitle").textContent = "商品編集";
  $("mName").value = p.name || "";
  $("mPrice").value = String(p.price ?? 0);
  $("mStock").value = String(p.stock ?? 0);
  $("mSku").value = p.sku || "";
  $("btnDeleteProduct").style.display = "inline-block";
  setMsg($("modalMsg"), "", "");
  $("modal").classList.remove("hidden");
}
function closeModal(){
  $("modal").classList.add("hidden");
}

async function saveProduct(){
  const msg = $("modalMsg");
  setMsg(msg, "", "");

  const name = $("mName").value.trim();
  const price = Number($("mPrice").value || 0);
  const stock = Number($("mStock").value || 0);
  const sku = $("mSku").value.trim();

  if(!name){
    setMsg(msg, "商品名は必須です", "warn");
    return;
  }
  if(!Number.isFinite(price) || price < 0 || !Number.isFinite(stock) || stock < 0){
    setMsg(msg, "価格/在庫を正しく入力してください", "warn");
    return;
  }

  if(editingId == null){
    await putProduct({ name, price, stock, sku });
    await addMove({ ts: nowISO(), day: todayKey(), type:"product_add", productId:null, name, price, qty:0, note:"" });
  }else{
    const old = productsCache.find(x=>x.id===editingId);
    await putProduct({ id: editingId, name, price, stock, sku });
    await addMove({ ts: nowISO(), day: todayKey(), type:"product_edit", productId:editingId, name, price, qty:0, note:"" });
  }
  await reloadAll();
  closeModal();
}

async function deleteEditingProduct(){
  if(editingId==null) return;
  const p = productsCache.find(x=>x.id===editingId);
  if(!p) return;
  if(!confirm(`削除しますか？\n${p.name}`)) return;

  await deleteProduct(editingId);
  await addMove({ ts: nowISO(), day: todayKey(), type:"product_delete", productId:editingId, name:p.name, price:p.price, qty:0, note:"" });
  editingId = null;
  await reloadAll();
  closeModal();
}

async function exportCSV(){
  const rows = await getMoves(10000);
  const header = ["ts","type","name","qty","price"];
  const lines = [header.join(",")];
  for(const r of rows.slice().reverse()){ // 古い順で出す
    const line = [
      csvEscape(r.ts),
      csvEscape(r.type),
      csvEscape(r.name || ""),
      String(r.qty ?? ""),
      String(r.price ?? "")
    ].join(",");
    lines.push(line);
  }
  downloadText("moves.csv", lines.join("\n"), "text/csv");
}

async function exportJSON(){
  const products = await getAllProducts();
  const moves = await getMoves(20000);
  const blob = { exportedAt: nowISO(), products, moves };
  downloadText("backup.json", JSON.stringify(blob, null, 2), "application/json");
}

async function importJSON(file){
  const text = await file.text();
  const blob = JSON.parse(text);

  if(!blob.products || !blob.moves){
    alert("不正なJSONです");
    return;
  }

  // 全削除して復元（シンプル運用）
  await wipeAll(false);

  // products復元
  for(const p of blob.products){
    // idを保持して入れる（autoIncrementでもputでOK）
    await putProduct(p);
  }
  // moves復元
  for(const m of blob.moves.slice().reverse()){
    await addMove(m);
  }
  await reloadAll();
  await loadHistory();
  alert("復元しました");
}

async function wipeAll(confirmFirst=true){
  if(confirmFirst && !confirm("全データを削除します。よろしいですか？")) return;

  // DBを削除して再作成が確実
  db.close();
  await new Promise((resolve, reject)=>{
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = ()=>resolve();
    req.onerror = ()=>reject(req.error);
  });
  await openDB();
  await reloadAll();
  await loadHistory();
}

async function seedSample(){
  const existing = await getAllProducts();
  if(existing.length>0 && !confirm("既に商品があります。サンプルを追加しますか？")) return;

  const samples = [
    { name:"アクキーA", price:800, stock:20, sku:"SKU-ACKY-A" },
    { name:"ステッカーB", price:300, stock:50, sku:"SKU-STKB-B" },
    { name:"本C", price:1200, stock:10, sku:"SKU-BOOK-C" },
  ];
  for(const s of samples) await putProduct(s);
  await addMove({ ts: nowISO(), day: todayKey(), type:"seed", productId:null, name:"(seed)", price:0, qty:0, note:"" });
  await reloadAll();
  alert("サンプル投入しました");
}

async function resetToday(){
  if(!confirm("今日の履歴だけ削除します。よろしいですか？")) return;
  await deleteMovesOfDay(todayKey());
  await loadHistory();
}

// ---------- UI Wiring ----------
function setupTabs(){
  document.querySelectorAll(".tab").forEach(btn=>{
    btn.addEventListener("click", ()=>{
      document.querySelectorAll(".tab").forEach(x=>x.classList.remove("active"));
      btn.classList.add("active");
      const tab = btn.dataset.tab;
      document.querySelectorAll(".panel").forEach(p=>p.classList.add("hidden"));
      $(`tab-${tab}`).classList.remove("hidden");
    });
  });
}

function escapeHtml(s){
  return String(s).replace(/[&<>"']/g, (m)=>({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[m]));
}
function csvEscape(s){
  s = String(s ?? "");
  if(/[,"\n]/.test(s)) return `"${s.replaceAll('"','""')}"`;
  return s;
}
function downloadText(filename, text, mime){
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

window.addEventListener("load", async ()=>{
  setupTabs();
  await openDB();
  await reloadAll();
  await loadHistory();

  $("searchSell").addEventListener("input", renderSellList);
  $("searchStock").addEventListener("input", renderStockList);

  $("btnCheckout").addEventListener("click", checkout);
  $("btnClearCart").addEventListener("click", ()=>{
    cart.clear(); renderSellList(); renderCart(); setMsg($("sellMsg"), "カートをクリアしました", "ok");
  });

  $("btnNewProduct").addEventListener("click", openModalForNew);
  $("btnSave").addEventListener("click", saveProduct);
  $("btnCancel").addEventListener("click", closeModal);
  $("btnDeleteProduct").addEventListener("click", deleteEditingProduct);

  $("btnReloadHistory").addEventListener("click", loadHistory);
  $("btnExportCsv").addEventListener("click", exportCSV);
  $("btnExportJson").addEventListener("click", exportJSON);
  $("fileImportJson").addEventListener("change", (e)=>{
    const f = e.target.files?.[0];
    if(f) importJSON(f);
    e.target.value = "";
  });

  $("btnWipeAll").addEventListener("click", ()=>wipeAll(true));
  $("btnSeed").addEventListener("click", seedSample);
  $("btnResetToday").addEventListener("click", resetToday);

  $("btnBackup").addEventListener("click", exportJSON);
});
