/* Old PC: populate the theme's original review carousels from approved store data. */
(() => {
  if (window.oldpcReviewDesk) return;
  const config = document.querySelector('[data-oldpc-review-config]');
  if (!config || config.dataset.enabled === 'false') return;
  const shop = (config.dataset.shop || '').trim().toLowerCase(), product = (config.dataset.product || '').trim();
  const base = 'https://brand-review-desk.broadsunbird.chatgpt.site/api/storefront-reviews';
  const originals = new Map(), models = new Map();
  const number = new Intl.NumberFormat(document.documentElement.lang || 'en', {maximumFractionDigits: 1});
  const rating = value => number.format(Math.round(Number(value) * 10) / 10);
  const count = value => number.format(Number(value));
  let busy = false, disposed = false, active = false, featuredIds = [];
  function remember(node) {
    if (!node || !node.isConnected || originals.has(node)) return;
    originals.set(node, {children:[...node.childNodes].map(child=>child.cloneNode(true)),style:node.getAttribute('style'),hidden:node.hidden,label:node.getAttribute('aria-label')});
  }
  function text(node,value) { if(node && node.textContent!==value){remember(node);node.textContent=value;} }
  function stars(node,value) {
    if(!node)return;remember(node);node.textContent='★★★★★';
    node.setAttribute('aria-label',rating(value)+' out of 5 stars');
    node.style.backgroundImage=`linear-gradient(90deg,#f59e0b ${Number(value)/5*100}%,#d1d5db ${Number(value)/5*100}%)`;
    node.style.backgroundClip='text';node.style.webkitBackgroundClip='text';node.style.color='transparent';node.style.width='max-content';node.style.maxWidth='100%';
  }
  function dateText(value) {
    if(!value)return '';
    const date=new Date(value.slice(0,10)+'T12:00:00Z');
    return Number.isNaN(date.getTime())?'':new Intl.DateTimeFormat(document.documentElement.lang||'en',{year:'numeric',month:'short',day:'numeric',timeZone:'UTC'}).format(date);
  }
  function model(root,home) {
    if(models.has(root))return models.get(root);
    remember(root);
    const prefix=home?'bp-rm-':'bp-prv-',suffix=(root.dataset.oldpcSectionId||'').trim();
    const find=(name,within=root)=>within.querySelector('.'+CSS.escape(prefix+name+'-'+suffix));
    const track=find('track'),prototype=find('card',track);
    if(!track||!prototype)throw Error('Original Old PC carousel markup is missing.');
    const state={home,track,prototype:prototype.cloneNode(true),find,key:null};models.set(root,state);return state;
  }
  function setCard(card,review,state,duplicate) {
    const find=name=>state.find(name,card);
    const put=(name,value)=>{const node=find(name);if(node)node.textContent=value;};
    card.dataset.oldpcReviewId=review.id;
    if(duplicate)card.setAttribute('aria-hidden','true');else card.removeAttribute('aria-hidden');
    stars(find('stars'),review.rating);
    put(state.home?'text':'body',review.body);put('name',review.author);
    if(state.home){
      put('avatar',Array.from(review.author.trim())[0]?.toUpperCase()||'');
      put('loc',[review.product_title,dateText(review.reviewed_at)].filter(Boolean).join(' · '));
      find('verified')?.remove();
    }else{
      put('date',dateText(review.reviewed_at));
      const loc=find('loc');if(loc){loc.textContent='';loc.hidden=true;}
      find('vbadge')?.remove();
    }
  }
  function render(root,data,records,home) {
    const state=model(root,home);root.dataset.oldpcReady='true';root.setAttribute('aria-busy','false');root.querySelector('[data-oldpc-error]')?.remove();
    if(home){
      root.hidden=!records.length;
      text(root.querySelector('[data-oldpc-home-label]'),'Customer reviews');
    }else{
      const meta=state.find('meta');
      const summaryKey=JSON.stringify([data.total,data.average]);
      if(meta&&state.summaryKey!==summaryKey){state.summaryKey=summaryKey;
        if(!data.total)meta.textContent='No reviews yet';
        else{const star=document.createElement('span');stars(star,data.average);meta.replaceChildren(star,document.createTextNode(' '+rating(data.average)+'/5 · '+count(data.total)+' '+(data.total===1?'review':'reviews')));}
      }
    }
    const key=JSON.stringify(records);
    if(state.key===key)return;
    // Keep the original animated track, masks, card structure, widths and CSS.
    const cards=[];
    for(let copy=0;copy<2;copy++)for(const review of records){const card=state.prototype.cloneNode(true);setCard(card,review,state,copy===1);cards.push(card);}
    state.track.replaceChildren(...cards);state.key=key;
    state.track.setAttribute('aria-label',home?'Customer reviews from this store':'Customer reviews for this product');
  }
  function restore() {
    for(const [node,old] of originals){
      node.replaceChildren(...old.children.map(child=>child.cloneNode(true)));
      old.style===null?node.removeAttribute('style'):node.setAttribute('style',old.style);
      node.hidden=old.hidden;old.label===null?node.removeAttribute('aria-label'):node.setAttribute('aria-label',old.label);
      node.removeAttribute('aria-busy');node.removeAttribute('data-oldpc-ready');
    }
    originals.clear();models.clear();active=false;featuredIds=[];
    document.documentElement.dataset.oldpcReviewSource='legacy';
    window.bpStoreReviewTotalPromise?.then(total=>document.querySelectorAll('[data-bp-store-review-count]').forEach(node=>{node.textContent=count(total);})).catch(()=>{});
  }
  async function read(params) {
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),12000);
    try{
      const response=await fetch(base+'?'+new URLSearchParams({shop,...params}),{credentials:'omit',cache:'no-store',signal:controller.signal});
      if(response.status===404)return null;if(!response.ok)throw Error('Review feed unavailable');
      const data=await response.json();if(!data.publishedReviews||data.shop!==shop)throw Error('Invalid review feed');return data;
    }finally{clearTimeout(timeout);}
  }
  async function productReviews(first) {
    const rows=[...first.reviews],pages=Math.ceil(first.total/first.pageSize);
    for(let start=2;start<=pages;start+=3){
      const group=await Promise.all(Array.from({length:Math.min(3,pages-start+1)},(_,i)=>read({product_id:product,page:String(start+i)})));
      for(const data of group){if(!data||data.enabled===false||String(data.productId)!==product||data.total!==first.total)throw Error('Product reviews changed during refresh');rows.push(...data.reviews);}
    }
    if(rows.length!==first.total)throw Error('Incomplete product reviews');return rows;
  }
  async function refresh() {
    if(busy||disposed||document.hidden)return;busy=true;
    try{
      const productRoots=[...document.querySelectorAll('[data-oldpc-review-section]')],homeRoots=[...document.querySelectorAll('[data-oldpc-home-reviews]')];
      const [index,details,featured]=await Promise.all([
        read({}),product&&productRoots.length?read({product_id:product,page:'1'}):null,
        homeRoots.length?read({featured:'1',...(featuredIds.length?{ids:featuredIds.join(',')}:{})}):null
      ]);
      if(disposed)return;
      if(!index||index.enabled===false||details?.enabled===false||featured?.enabled===false){restore();return;}
      if(!Array.isArray(index.products)||!Number.isFinite(index.total))throw Error('Review summary unavailable');
      if(product&&productRoots.length&&(!details||String(details.productId)!==product))throw Error('Product feed unavailable');
      if(homeRoots.length&&(!featured?.featured||!Array.isArray(featured.reviews)))throw Error('Featured feed unavailable');
      const records=details?await productReviews(details):[];if(disposed)return;
      const byProduct=new Map(index.products.map(row=>[String(row.id),row]));if(details)byProduct.set(product,details);
      document.querySelectorAll('[data-oldpc-product-rating]').forEach(node=>{
        const row=byProduct.get((node.dataset.oldpcProductRating||'').trim())||{total:0,average:null},main=node.matches('a');
        stars(node.children[0],row.average||0);text(node.children[1],row.total?rating(row.average)+(main?'/5':''):'');
        text(node.children[2],main?'('+count(row.total)+' '+(row.total===1?'review':'reviews')+')':'('+count(row.total)+')');
      });
      document.querySelectorAll('[data-oldpc-store-rating]').forEach(node=>{
        remember(node);node.hidden=!index.total;stars(node.querySelector('[data-oldpc-store-stars]'),index.average||0);
        text(node.querySelector('[data-oldpc-store-average]'),index.total?rating(index.average)+'/5':'');
        text(node.querySelector('[data-bp-store-review-count]'),count(index.total));text(node.querySelector('[data-oldpc-store-label]'),'customer reviews');
      });
      document.querySelectorAll('[data-oldpc-legacy-widget]').forEach(node=>{remember(node);node.hidden=true;});
      if(details)productRoots.forEach(root=>render(root,details,records,false));
      if(featured){featuredIds=featured.reviews.map(row=>row.id);homeRoots.forEach(root=>render(root,featured,featured.reviews,true));}
      // Reveal only after every visible original carousel has its real content.
      active=true;document.documentElement.dataset.oldpcReviewSource='desk';
    }catch{
      if(!active){
        document.documentElement.dataset.oldpcReviewSource='error';
        document.querySelectorAll('[data-oldpc-review-section],[data-oldpc-home-reviews]').forEach(root=>{
          remember(root);root.setAttribute('aria-busy','false');
          if(!root.querySelector('[data-oldpc-error]')){const message=document.createElement('p');message.dataset.oldpcError='';message.setAttribute('role','status');message.textContent='Reviews are temporarily unavailable.';root.append(message);}
        });
      }
    }finally{busy=false;}
  }
  const onVisible=()=>{if(!document.hidden)refresh();},onSection=()=>refresh(),timer=setInterval(refresh,5000);
  document.addEventListener('visibilitychange',onVisible);document.addEventListener('shopify:section:load',onSection);
  window.oldpcReviewDesk={refresh,dispose(){disposed=true;clearInterval(timer);document.removeEventListener('visibilitychange',onVisible);document.removeEventListener('shopify:section:load',onSection);restore();}};
  refresh();
})();
