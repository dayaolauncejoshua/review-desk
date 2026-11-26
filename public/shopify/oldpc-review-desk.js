/* Review Desk connector for the Old PC theme. Store identity comes from shop.permanent_domain. */
(() => {
  if (window.oldpcReviewDesk) return;
  const config = document.querySelector('[data-oldpc-review-config]');
  if (!config || config.dataset.enabled === 'false') return;
  const shop = config.dataset.shop, product = config.dataset.product;
  const base = 'https://brand-review-desk.broadsunbird.chatgpt.site/api/storefront-reviews';
  const originals = new Map();
  let busy = false, disposed = false, requestedPages = 1, active = false;
  const format = n => new Intl.NumberFormat(document.documentElement.lang || 'en').format(n);
  function remember(node) {
    if (!originals.has(node)) originals.set(node, {children:[...node.childNodes].map(n=>n.cloneNode(true)),style:node.getAttribute('style'),hidden:node.hidden,label:node.getAttribute('aria-label')});
  }
  function restore() {
    for (const [node,old] of originals) {
      node.replaceChildren(...old.children.map(n=>n.cloneNode(true)));
      old.style === null ? node.removeAttribute('style') : node.setAttribute('style',old.style);
      node.hidden = old.hidden;
      old.label === null ? node.removeAttribute('aria-label') : node.setAttribute('aria-label',old.label);
    }
    document.querySelectorAll('[data-oldpc-review-section]').forEach(node=>delete node.dataset.rdSignature);
    originals.clear(); active=false;
    document.documentElement.dataset.oldpcReviewSource='legacy';
    window.bpStoreReviewTotalPromise?.then(count=>document.querySelectorAll('[data-bp-store-review-count]').forEach(node=>{node.textContent=format(count);})).catch(()=>{});
  }
  function text(node,value) { if(node){remember(node);node.textContent=value;} }
  function stars(node,value) {
    if(!node)return;remember(node);node.textContent='★★★★★';node.setAttribute('aria-label',`${Number(value).toFixed(1)} out of 5 stars`);
    node.style.background=`linear-gradient(90deg,#f59e0b ${Number(value)/5*100}%,#d1d5db ${Number(value)/5*100}%)`;
    node.style.backgroundClip='text';node.style.webkitBackgroundClip='text';node.style.color='transparent';
  }
  function element(tag,cls,value) { const node=document.createElement(tag);if(cls)node.className=cls;if(value!==undefined)node.textContent=value;return node; }
  function renderSection(root,data,records) {
    const key=JSON.stringify([data.total,data.average,records,requestedPages]);
    if(root.dataset.rdSignature===key)return;
    remember(root);root.replaceChildren();root.dataset.rdSignature=key;
    const suffix=root.dataset.oldpcSectionId,cls=name=>`bp-prv-${name}-${suffix}`;
    const header=element('div',cls('hdr')),heading=element('h2','',root.dataset.heading||'Customer Reviews'),meta=element('div',cls('meta'));
    header.append(heading,meta);root.append(header);
    if(!data.total){meta.textContent='No reviews yet';return;}
    const rating=element('span');stars(rating,data.average);meta.append(rating,document.createTextNode(` ${Number(data.average).toFixed(1)}/5 · ${format(data.total)} ${data.total===1?'review':'reviews'}`));
    const wrap=element('div',cls('track-wrap')),track=element('div',cls('track'));
    wrap.setAttribute('aria-label','Customer reviews');wrap.tabIndex=0;wrap.append(track);root.append(wrap);
    function card(review){
      const item=element('article',cls('card')),top=element('div',cls('top')),star=element('span',cls('stars'));
      stars(star,review.rating);top.append(star);
      if(review.reviewed_at){const time=element('time',cls('date'));time.dateTime=review.reviewed_at;const date=new Date(review.reviewed_at.slice(0,10)+'T12:00:00Z');if(!Number.isNaN(date.getTime()))time.textContent=new Intl.DateTimeFormat(document.documentElement.lang||'en',{year:'numeric',month:'short',day:'numeric',timeZone:'UTC'}).format(date);top.append(time);}
      const foot=element('div',cls('foot'));foot.append(element('span',cls('name'),review.author));
      item.append(top,element('div',cls('body'),review.body),foot);return item;
    }
    for(const review of records)track.append(card(review));
    // Native horizontal scrolling keeps long review sets readable on touch and keyboard.
    wrap.style.cssText='overflow-x:auto;mask-image:none;-webkit-mask-image:none;padding:0 24px 16px;max-width:1100px;margin-inline:auto;';
    track.style.cssText='animation:none;width:max-content;';
    if(records.length<data.total){const controls=element('div',cls('hdr')),button=element('button','button','Show more reviews');button.type='button';button.dataset.oldpcMore='';button.addEventListener('click',()=>{if(busy)return;requestedPages++;button.disabled=true;button.textContent='Loading…';refresh();});controls.append(button);root.append(controls);}
  }
  async function read(params) {
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),12000);
    try {const response=await fetch(base+'?'+new URLSearchParams({shop,...params}),{credentials:'omit',cache:'no-store',signal:controller.signal});if(response.status===404)return null;if(!response.ok)throw Error('Review feed unavailable');const data=await response.json();if(!data.publishedReviews||data.shop!==shop)throw Error('Invalid review feed');return data;}
    finally{clearTimeout(timeout);}
  }
  async function refresh() {
    if(busy||disposed||document.hidden)return;busy=true;
    try {
      const index=await read({});if(disposed)return;
      if(!index||index.enabled===false){restore();return;}
      if(!Array.isArray(index.products)||!Number.isFinite(index.total))throw Error('Review summary unavailable');
      let details=null,records=[];
      if(product&&document.querySelector('[data-oldpc-review-section]')){
        const first=await read({product_id:product,page:'1'});if(!first||String(first.productId)!==product)throw Error('Product review feed unavailable');
        if(first.enabled===false){restore();return;}details=first;records=[...first.reviews];
        const pages=Math.min(requestedPages,Math.max(1,Math.ceil(first.total/first.pageSize)));
        for(let page=2;page<=pages;page++){const next=await read({product_id:product,page:String(page)});if(!next||String(next.productId)!==product||next.enabled===false)throw Error('Product review feed unavailable');records.push(...next.reviews);}
      }
      if(disposed)return;
      active=true;document.documentElement.dataset.oldpcReviewSource='desk';
      const byProduct=new Map(index.products.map(row=>[String(row.id),row]));
      if(details)byProduct.set(product,details);
      document.querySelectorAll('[data-oldpc-product-rating]').forEach(node=>{
        const row=byProduct.get(node.dataset.oldpcProductRating)||{total:0,average:null};
        const main=node.matches('a');stars(node.children[0],row.average||0);text(node.children[1],row.total?Number(row.average).toFixed(1)+(main?'/5':''):'');text(node.children[2],main?`(${format(row.total)} ${row.total===1?'review':'reviews'})`:`(${format(row.total)})`);
      });
      document.querySelectorAll('[data-oldpc-store-rating]').forEach(node=>{
        remember(node);node.hidden=!index.total;
        stars(node.querySelector('[data-oldpc-store-stars]'),index.average||0);
        text(node.querySelector('[data-oldpc-store-average]'),index.total?Number(index.average).toFixed(1)+'/5':'');
        text(node.querySelector('[data-bp-store-review-count]'),format(index.total));
        text(node.querySelector('[data-oldpc-store-label]'),'customer reviews');
      });
      document.querySelectorAll('[data-oldpc-legacy-widget]').forEach(node=>{remember(node);node.hidden=true;});
      if(details)document.querySelectorAll('[data-oldpc-review-section]').forEach(root=>renderSection(root,details,records));
    } catch {
      document.querySelectorAll('[data-oldpc-more]').forEach(node=>{node.disabled=false;node.textContent='Try loading more reviews';});
    } finally {busy=false;}
  }
  const timer=setInterval(refresh,5000),onVisible=()=>{if(!document.hidden)refresh();},onSection=()=>refresh();
  document.addEventListener('visibilitychange',onVisible);document.addEventListener('shopify:section:load',onSection);
  window.oldpcReviewDesk={refresh,dispose(){disposed=true;clearInterval(timer);document.removeEventListener('visibilitychange',onVisible);document.removeEventListener('shopify:section:load',onSection);if(active)restore();}};
  refresh();
})();
