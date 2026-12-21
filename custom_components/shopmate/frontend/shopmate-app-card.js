const TAG = 'shopmate-app-card';
const EAN_L = ['0001101','0011001','0010011','0111101','0100011','0110001','0101111','0111011','0110111','0001011'];
const EAN_R = EAN_L.map(bits => bits.replace(/[01]/g, bit => bit === '0' ? '1' : '0'));
const EAN_G = EAN_R.map(bits => [...bits].reverse().join(''));
const EAN_PARITY = ['LLLLLL','LLGLGG','LLGGLG','LLGGGL','LGLLGG','LGGLLG','LGGGLL','LGLGLG','LGLGGL','LGGLGL'];
function validEAN(code) {
  if (!/^(?:[0-9]{8}|[0-9]{12,13})$/.test(code)) return false;
  const sum = [...code.slice(0,-1)].reverse().reduce((total, digit, index) => total+Number(digit)*(index%2 ? 1 : 3),0);
  return (sum+Number(code.at(-1)))%10 === 0;
}
function decodeEANBits(bits) {
  const count = bits.length === 95 ? 6 : 4;
  const middle = 3+count*7;
  if (bits.slice(0,3) !== '101' || bits.slice(middle,middle+5) !== '01010' || bits.slice(-3) !== '101') return '';
  let left = '', right = '', parity = '';
  for (let position=0; position<count; position++) {
    const encoded = bits.slice(3+position*7,10+position*7);
    const digit = EAN_L.indexOf(encoded);
    const alt = count === 6 ? EAN_G.indexOf(encoded) : -1;
    const rightDigit = EAN_R.indexOf(bits.slice(middle+5+position*7,middle+12+position*7));
    if ((digit < 0 && alt < 0) || rightDigit < 0) return '';
    parity += digit >= 0 ? 'L' : 'G';
    left += digit >= 0 ? digit : alt;
    right += rightDigit;
  }
  const leading = count === 6 ? EAN_PARITY.indexOf(parity) : '';
  if (leading === -1) return '';
  const code = String(leading)+left+right;
  return validEAN(code) ? code : '';
}
function readEANLine(values, formats=[[59,95],[43,67]], parse=decodeEANBits) {
  let low=255, high=0;
  for (const value of values) { low=Math.min(low,value); high=Math.max(high,value); }
  if (high-low < 45) return '';
  for (const fraction of [.44,.55,.65]) {
    const threshold=low+(high-low)*fraction;
    const binary=values.map(value=>value<threshold?1:0);
    for (const line of [binary,binary.slice().reverse()]) {
      const starts=[];
      for (let x=1;x<line.length;x++) if (line[x]!==line[x-1]) starts.push(x);
      for (let i=0;i<starts.length;i++) {
        const start=starts[i];
        if (!line[start]) continue;
        for (const [runs,modules] of formats) {
          const end=starts[i+runs];
          if (!end) continue;
          const width=(end-start)/modules;
          if (width<1.15 || start-(starts[i-1]||0)<width*4 || (starts[i+runs+1]||line.length)-end<width*4) continue;
          let sample='';
          for (let module=0;module<modules;module++) sample+=line[Math.floor(start+(module+.5)*width)];
          const result=parse(sample);
          if(result) return result;
        }
      }
    }
  }
  return '';
}
function readEANFrame(source, canvas, decodeLine=readEANLine) {
  const width=source.videoWidth || source.naturalWidth || source.width;
  const height=source.videoHeight || source.naturalHeight || source.height;
  if (!width || !height) return '';
  const scale=Math.min(1,960/Math.max(width,height));
  const w=Math.max(1,Math.round(width*scale)), h=Math.max(1,Math.round(height*scale));
  if(canvas.width!==w || canvas.height!==h) { canvas.width=w; canvas.height=h; }
  const context=canvas.getContext('2d',{willReadFrequently:true});
  if (!context) return '';
  context.drawImage(source,0,0,w,h);
  const found=new Map();
  const test=(pixels,count)=>{
    const line=new Uint8Array(count);
    for(let i=0;i<count;i++){ const p=i*4; line[i]=(pixels[p]*3+pixels[p+1]*6+pixels[p+2])/10; }
    const code=decodeLine(line);
    if(code) found.set(code,(found.get(code)||0)+1);
    return code;
  };
  for(const offset of [.3,.4,.5,.6,.7]) {
    for(const code of [test(context.getImageData(0,Math.floor(h*offset),w,1).data,w),test(context.getImageData(Math.floor(w*offset),0,1,h).data,h)]) {
      if(code && found.get(code)>=2) return code;
    }
  }
  return '';
}

// Code 128 symbol widths, as specified by ISO/IEC 15417.
const CODE128='212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112'.split(' ');
const WALLET_FORMATS = {
  qrcode:'QR Code', ean13:'EAN-13', ean8:'EAN-8', upca:'UPC-A', upce:'UPC-E',
  code128:'Code 128', code39:'Code 39', pdf417:'PDF417', datamatrix:'Data Matrix'
};
const walletLibraries = new Map();
function walletLibrary(path, globalName) {
  if (!walletLibraries.has(path)) {
    walletLibraries.set(path,new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      script.src=new URL(path,import.meta.url).href;
      script.onload=()=>window[globalName] ? resolve(window[globalName]) : reject(Error('Library unavailable'));
      script.onerror=()=>{script.remove();reject(Error('Library unavailable'));};
      document.head.append(script);
    }).catch(error=>{walletLibraries.delete(path);throw error;}));
  }
  return walletLibraries.get(path);
}
function walletFormat(kind,code) {
  if(Object.hasOwn(WALLET_FORMATS,kind))return kind;
  if (kind==='ean' || kind==='auto') {
    if (validEAN(code)) return {8:'ean8',12:'upca',13:'ean13'}[code.length];
  }
  return '';
}
async function drawWalletCode(canvas,kind,code) {
  if (!Object.hasOwn(WALLET_FORMATS,kind) || !code || code.length>512) throw Error('Invalid loyalty code');
  const renderer=await walletLibrary('wallet-vendor/bwip-4.7.0.js','bwipjs');
  renderer.toCanvas(canvas,{bcid:kind,text:code,scale:4,padding:12,backgroundcolor:'FFFFFF',barcolor:'000000'});
  canvas.dataset.square=String(kind==='qrcode'||kind==='datamatrix');
}
function decodeUPCEBits(bits) {
  if (bits.slice(0,3)!=='101' || bits.slice(-6)!=='010101') return '';
  const masks=[[56,52,50,49,44,38,35,42,41,37],[7,11,13,14,19,25,28,21,22,26]];
  let digits='', mask=0;
  for (let i=0;i<6;i++){
    const word=bits.slice(3+7*i,10+7*i);
    const l=EAN_L.indexOf(word), g=EAN_G.indexOf(word);
    if(l<0 && g<0) return '';
    if(g>=0) mask|=1<<(5-i);
    digits+=l>=0?l:g;
  }
  const system=masks[0].includes(mask)?0:1;
  const check=masks[system].indexOf(mask);
  if(check<0)return '';
  const [a,b,c,d,e,f]=digits;
  const expanded='012'.includes(f)?a+b+f+'0000'+c+d+e:
    f==='3'?a+b+c+'00000'+d+e:f==='4'?a+b+c+d+'00000'+e:a+b+c+d+e+'0000'+f;
  return validEAN(system+expanded+check)?system+digits+check:'';
}
async function decodeWalletCode(source) {
  const z=await walletLibrary('wallet-vendor/zxing-0.21.3.js','ZXing');
  const width=source.videoWidth || source.naturalWidth;
  const height=source.videoHeight || source.naturalHeight;
  if(!width || !height)return null;
  const scale=Math.min(1,1200/Math.max(width,height));
  const canvas=document.createElement('canvas');
  canvas.width=Math.max(1,Math.round(width*scale));
  canvas.height=Math.max(1,Math.round(height*scale));
  const context=canvas.getContext('2d',{willReadFrequently:true});
  context.drawImage(source,0,0,canvas.width,canvas.height);
  const {data}=context.getImageData(0,0,canvas.width,canvas.height);
  const pixels=new Uint8ClampedArray(canvas.width*canvas.height);
  for(let p=0,i=0;p<pixels.length;p++,i+=4){
    pixels[p]=data[i+3]===0 ? 255 : (data[i]*3+data[i+1]*6+data[i+2])/10;
  }
  const types={QR_CODE:'qrcode',EAN_13:'ean13',EAN_8:'ean8',UPC_A:'upca',UPC_E:'upce',
    CODE_128:'code128',CODE_39:'code39',PDF_417:'pdf417',DATA_MATRIX:'datamatrix'};
  const byId=new Map(Object.entries(types).map(([name,id])=>[z.BarcodeFormat[name],id]));
  const hints=new Map([[z.DecodeHintType.POSSIBLE_FORMATS,[...byId.keys()]],[z.DecodeHintType.TRY_HARDER,true]]);
  const image=new z.BinaryBitmap(new z.HybridBinarizer(new z.RGBLuminanceSource(pixels,canvas.width,canvas.height)));
  try {
    const result=new z.MultiFormatReader().decode(image,hints);
    const value=result.getText();
    const format=byId.get(result.getBarcodeFormat());
    return format && value && value.length<=512 ? {value,format} : null;
  } catch {
    const value=readEANFrame(source,canvas,line=>readEANLine(line,[[33,51]],decodeUPCEBits));
    return value?{value,format:'upce'}:null;
  }
}

const SENSOR = 'sensor.shopmate_products';
function sharedList(states={}) {
  return states['todo.shopping_list'] || Object.values(states).find(state=>state.attributes?.shopmate_shared === true);
}
const PAGES = ['home','shopping','products','stores','smart','settings','inventory','wallet','recipes'];
const ICONS = ['mdi:home-variant-outline','mdi:cart-outline','mdi:view-grid-outline','mdi:store-outline','mdi:creation-outline','mdi:cog-outline','mdi:warehouse','mdi:wallet-outline','mdi:chef-hat'];
const COPY = {
  pl: ['Start','Zakupy','Produkty','Sklepy','Smart','Ustawienia','Do kupienia','Kupione','Sugestie dla Ciebie','Najcz\u0119\u015bciej kupowane','Ostatnio dodane','Szukaj produkt\u00f3w','Wszystkie kategorie','Dodaj','Zapisz','Edytuj','Usu\u0144','Anuluj','Ilo\u015b\u0107','Wariant','Sklep','Priorytet','Historia zakup\u00f3w','J\u0119zyk karty','Motyw','Systemowy','Jasny','Ciemny','Brak pozycji','Operacja nie powiod\u0142a si\u0119.','Od\u015bwie\u017c','Zapisano','Sensor ShopMate jest niedost\u0119pny.','Zdj\u0119cia produkt\u00f3w','Domy\u015blny','Nazwa','Rozmiar kart','Kompaktowy','Du\u017cy','Ostatnio kupowane','Cz\u0119sto kupowane','Niedawno kupowane','Inne','Kolejno\u015b\u0107 kategorii','Przesu\u0144 wy\u017cej','Przesu\u0144 ni\u017cej','Brak sugestii na podstawie zakup\u00f3w','Wczytywanie listy zakup\u00f3w','Nie uda\u0142o si\u0119 od\u015bwie\u017cy\u0107 listy zakup\u00f3w.','Ostatnia dost\u0119pna lista','Liczba zakup\u00f3w'],
  en: ['Home','Shopping','Products','Stores','Smart','Settings','To buy','Bought','Suggestions for you','Frequently bought','Recently added','Search products','All categories','Add','Save','Edit','Remove','Cancel','Quantity','Variant','Store','Priority','Purchase history','Card language','Theme','System','Light','Dark','No items','The action failed.','Refresh','Saved','The ShopMate sensor is unavailable.','Product photos','Default','Name','Card size','Compact','Large','Recently bought','Often bought','Bought recently','Other','Category order','Move up','Move down','No suggestions yet','Loading shopping list','Shopping list could not be refreshed.','Last available shopping list','Purchase count']
};
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const array = value => Array.isArray(value) ? value : [];
const normalize = value => String(value ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\u0142/g, 'l');
function editDistance(left, right) {
  let beforePrevious;
  let previous = Array.from({length:right.length+1}, (_, index) => index);
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row];
    for (let col = 1; col <= right.length; col += 1) {
      current[col] = Math.min(current[col-1]+1, previous[col]+1, previous[col-1]+Number(left[row-1] !== right[col-1]));
      if (row > 1 && col > 1 && left[row-1] === right[col-2] && left[row-2] === right[col-1]) {
        current[col] = Math.min(current[col], beforePrevious[col-2]+1);
      }
    }
    beforePrevious = previous;
    previous = current;
  }
  return previous[right.length];
}
const words = value => normalize(value).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
function matchScore(term, candidates) {
  let best = Infinity;
  for (const candidate of candidates) {
    if (candidate === term) return 0;
    if (candidate.startsWith(term)) best = Math.min(best,1);
    else if (candidate.includes(term)) best = Math.min(best,2);
    else if (term.length >= 4 && Math.abs(term.length-candidate.length) <= (term.length >= 7 ? 2 : 1)) {
      const distance = editDistance(term,candidate);
      if (distance <= (term.length >= 7 ? 2 : 1)) best = Math.min(best,3+distance);
    }
  }
  return best;
}
const icon = name => '<ha-icon icon="'+esc(name)+'" aria-hidden="true"></ha-icon>';
const style = `<style>
:host{display:block;container-type:inline-size;font-family:var(--primary-font-family,system-ui,sans-serif)}
*{box-sizing:border-box}button,input,select{font:inherit}button{cursor:pointer}button:disabled{cursor:default;opacity:.52}button:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
.app{--bg:#f6f7f2;--surface:#fff;--ink:#172820;--muted:#57665e;--border:#dce5dc;--accent:#176444;--soft:#e7f3e9;--on:#fff;background:var(--bg);color:var(--ink);border:1px solid var(--border);border-radius:24px;overflow:hidden;color-scheme:light}
.app.dark{--bg:#141c18;--surface:#1e2a24;--ink:#f0f7f0;--muted:#b1c2b6;--border:#35443b;--accent:#9de8b7;--soft:#2a4335;--on:#10271a;color-scheme:dark}
header{padding:18px clamp(14px,4cqw,36px);background:var(--surface);display:flex;align-items:center;justify-content:space-between;gap:10px}header strong{font-size:1.25rem;letter-spacing:-.04em}header strong ha-icon{color:var(--accent);margin-inline-end:8px}ha-icon{--mdc-icon-size:20px}
nav{display:grid;grid-template-columns:repeat(9,minmax(0,1fr));padding:6px;background:var(--surface);border-bottom:1px solid var(--border);gap:2px}nav button{border:0;background:none;color:var(--muted);border-radius:12px;display:grid;justify-items:center;gap:5px;padding:8px 1px;font-size:clamp(.62rem,2.6cqw,.86rem);white-space:nowrap}nav button[aria-current=page]{background:var(--soft);color:var(--accent);font-weight:750}
main{padding:clamp(12px,4cqw,36px);min-height:320px}.view{animation:show .22s ease-out}@keyframes show{from{opacity:.55;transform:translateY(4px)}}@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
h1,h2,h3,p{margin:0}h1{font-size:clamp(1.6rem,6cqw,2.65rem);letter-spacing:-.055em}h2{font-size:1.2rem;letter-spacing:-.025em;margin-block:22px 10px}h3{font-size:1rem;overflow-wrap:anywhere}small,.muted{color:var(--muted)}
.hero{padding:clamp(16px,5cqw,42px);border-radius:20px;background:linear-gradient(135deg,var(--soft),var(--surface));border:1px solid var(--border)}.stats{display:flex;flex-wrap:wrap;gap:10px;margin-top:16px}.stats button{min-width:100px;text-align:start}.group{margin:14px 2px 5px;color:var(--muted)}@container (max-width:345px){nav{grid-template-columns:repeat(3,minmax(0,1fr))}nav button{font-size:.72rem}}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,150px),1fr));gap:12px}.large .grid{grid-template-columns:repeat(auto-fit,minmax(min(100%,215px),1fr))}@container (min-width:365px){.grid{grid-template-columns:repeat(auto-fill,minmax(150px,1fr))}.large .grid{grid-template-columns:repeat(auto-fill,minmax(185px,1fr))}}
.tile,.row,.empty{background:var(--surface);border:1px solid var(--border);border-radius:16px;min-width:0}.tile{overflow:hidden;display:flex;flex-direction:column}.tile .body{padding:12px;display:grid;gap:6px;flex:1}.tile button{justify-self:start;align-self:end}.art{position:relative;display:grid;place-items:center;aspect-ratio:4 / 3;background:linear-gradient(145deg,var(--soft),var(--bg));color:var(--accent);overflow:hidden}.art ha-icon{--mdc-icon-size:43px}.art img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}.large .art{aspect-ratio:1}.row{display:flex;align-items:center;gap:12px;padding:10px;margin-block:8px;flex-wrap:wrap}.row>.art{width:78px;height:68px;aspect-ratio:auto;border-radius:12px}.row>.art ha-icon{--mdc-icon-size:30px}.row .body{flex:1;min-width:110px}.actions,.filters{display:flex;gap:7px;flex-wrap:wrap}.filters{margin-block:14px}.filters input{flex:1 1 160px}.empty{padding:14px;color:var(--muted)}
.btn,input,select{border:1px solid var(--border);border-radius:10px;padding:8px 10px;background:var(--surface);color:var(--ink);min-height:40px;max-width:100%}.btn:hover:not(:disabled){border-color:var(--accent)}.primary{background:var(--accent);border-color:var(--accent);color:var(--on);font-weight:720}.notice{margin-block:10px;color:var(--muted)}.busy{min-height:1em}
.settings{display:grid;gap:12px;margin-top:14px}.settings label,form label{display:grid;gap:5px}dialog{padding:19px;border:1px solid var(--border);border-radius:18px;background:var(--surface);color:var(--ink);width:min(92vw,420px);max-height:88vh;overflow:auto}dialog::backdrop{background:#101b17a8}.inv-place{min-height:72px;display:grid;gap:4px;justify-items:start}.inv-place[aria-pressed=true]{background:var(--soft);color:var(--accent);border-color:var(--accent)}.scanner-controls{margin-block:12px}.scanner-controls video{display:block;width:100%;max-height:340px;background:#101b17;border-radius:14px;margin-top:10px}.scanner-controls input[type=file]{max-width:155px}.scanner-controls [hidden],form[hidden]{display:none!important}#packaged-products form{margin-bottom:12px}#pack-search{margin-bottom:12px}form{display:grid;gap:12px}dialog .actions{justify-content:flex-end;margin-top:8px}

/* Shared layout and controls across the card. */
.app{border-radius:26px;--shadow:0 8px 26px rgba(19,55,36,.06);line-height:1.45}
header{min-height:66px}header strong{font-weight:800}.btn,.scanner-controls label.btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:42px;text-align:center}.btn ha-icon{--mdc-icon-size:18px;flex:none}.icon-control{min-width:42px}.tile,.row,.hero{box-shadow:var(--shadow)}.tile .body{padding:14px}.tile h3{line-height:1.25}.tile a{color:var(--accent);font-size:.84rem}.row .body small{display:block}.row .actions{align-items:center}.section-intro{color:var(--muted);margin:4px 0 18px;max-width:58ch}.hero-label{display:flex;align-items:center;gap:7px;color:var(--accent);font-weight:760;margin-bottom:10px}.hero p{color:var(--muted);margin-top:4px}.hero .stats{gap:8px}.hero .stats button{min-width:0}.home-section h2,#home-layout-settings h2{display:flex;align-items:center;gap:8px}.home-section h2 ha-icon,#home-layout-settings h2 ha-icon{color:var(--accent)}.layout-option input[type=checkbox]{min-height:0;width:18px;height:18px;vertical-align:middle}.settings select{width:min(100%,360px)}dialog h2{margin:0 0 5px}dialog .notice:empty{display:none}dialog label{font-weight:600}.scanner-controls{padding:11px;border:1px solid var(--border);border-radius:15px;background:var(--surface)}#start-ean{background:var(--accent);color:var(--on);border-color:var(--accent);font-weight:750}#start-ean ha-icon{--mdc-icon-size:22px}
@container(max-width:500px){.app{border-radius:19px}header{min-height:58px}nav{grid-template-columns:repeat(4,minmax(0,1fr));gap:4px}nav button{font-size:.69rem;white-space:normal;line-height:1.12}main{padding:12px}.row .actions{width:100%}.hero .stats{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}.hero .stats button:first-child{grid-column:1/-1}.scanner-controls label.btn{justify-content:flex-start;flex-wrap:wrap} }
@container(min-width:720px){nav button{padding:10px 4px}.hero .stats{margin-top:21px}.grid{gap:15px}}
.wallet-art{min-height:94px;display:grid;place-items:center;background:linear-gradient(128deg,var(--soft),var(--surface));color:var(--accent)}.wallet-art img{width:64px;height:64px;object-fit:contain;border-radius:13px;background:#fff}.wallet-art ha-icon{--mdc-icon-size:38px}.wallet-card .actions{gap:3px}.wallet-card .actions .btn{font-size:.78rem;padding:6px}.wallet-checkout{box-sizing:border-box;width:100dvw;height:100dvh;max-width:none;max-height:none;margin:0;border:0;border-radius:0;padding:clamp(16px,6vw,56px);background:#fff;color:#151515}.wallet-checkout .actions{justify-content:center}.wallet-code{display:grid;place-items:center;padding:16px 0}.wallet-code canvas{display:block;width:min(100%,760px);height:clamp(110px,26dvh,250px);image-rendering:pixelated}.wallet-number{text-align:center;font-size:1.2rem;letter-spacing:.06em;overflow-wrap:anywhere}.wallet-checkout h2{text-align:center}</style>`;


const responsiveStyle = `<style>
.sm-home{display:grid;gap:15px}.sm-panel{border:1px solid var(--border);border-radius:17px;background:var(--surface);padding:16px;min-width:0}
.sm-panel h2{margin:0 0 12px}.sm-greeting{font-weight:700;color:var(--accent)!important}
.sm-shortcuts{display:flex;flex-wrap:wrap;gap:8px}.sm-home-activity{min-width:0}.app>nav .sm-more{display:none}
.app>nav .mobile-search{display:none}
@container(max-width:599px){
  .app[data-page]>nav{position:sticky;bottom:0;inset-inline:auto;align-self:end;margin:0 10px 10px;max-width:none;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));overflow:visible;border-radius:18px;grid-row:3;z-index:4}
  .app{display:grid;padding-bottom:0;overflow:clip;overflow-clip-margin:12px}
  .app>main{grid-row:2}.app>nav button{width:100%;min-width:0;min-height:48px;white-space:normal}
  .app>nav button:nth-child(n+4){display:none}.app>nav button.sm-more{display:inline-flex;justify-content:center}
  .sm-home-activity .grid{grid-auto-flow:column;grid-template-columns:none;grid-auto-columns:minmax(145px,70%);overflow-x:auto;scroll-snap-type:x proximity}
  .sm-home-activity .tile{scroll-snap-align:start}.sm-home .hero .stats button:first-child{grid-column:auto}
}
@container(min-width:600px) and (max-width:979px){
  .app>nav{position:static;margin:0;max-width:none;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));box-shadow:none}
  .app{padding-bottom:0}.sm-home{grid-template-columns:repeat(2,minmax(0,1fr))}
  .sm-home>.hero,.sm-home-activity{grid-column:1/-1}
  .sm-home-activity{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
}
@container(min-width:980px){
  .app{display:grid;grid-template-columns:180px minmax(0,1fr);align-items:start;padding-bottom:0}
  .app>header{grid-column:1/-1}.app>nav{position:static;display:flex;flex-direction:column;align-self:stretch;box-shadow:none;border-inline-end:1px solid var(--border);margin:0;padding:12px}
  .app>nav button{display:flex;align-items:center;justify-content:start;padding:12px;gap:9px}
  .app>main{min-width:0}.sm-home{grid-template-columns:minmax(0,2fr) minmax(0,1fr)}
  .sm-home>.hero{grid-row:span 2}.sm-home-activity{grid-column:1/-1;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
}
@container(min-width:600px){.sm-home-activity>.appearance-shortcuts{grid-column:1/-1}.app .appearance-shortcuts .grid{grid-auto-flow:row;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));grid-auto-columns:auto;overflow:visible}}
.app .appearance-purchase{position:fixed;inset:auto 16px 88px auto;z-index:20;box-shadow:0 6px 25px #0003}
 .sm-welcome{width:min(90%,480px);padding:24px}.sm-welcome .actions{margin-top:18px}.sm-welcome p{margin:8px 0 15px}.sm-welcome-logo{color:var(--accent);font-weight:800}.sm-welcome select{width:100%}
.sm-coach{position:fixed;inset:auto 16px 85px auto;z-index:25;max-width:min(380px,calc(100vw - 32px));background:var(--surface);color:var(--ink);border:1px solid var(--border);border-radius:18px;padding:16px;box-shadow:0 6px 26px #0004}
.sm-coach h2{margin:0}.sm-coach p{margin:8px 0 12px}.sm-lesson-target{outline:3px solid var(--accent);outline-offset:4px;animation:sm-focus .58s ease-out}
@keyframes sm-focus{50%{outline-offset:9px;filter:brightness(1.15)}}@media(prefers-reduced-motion:reduce){.sm-lesson-target{animation:none}}
.app[data-reduce-motion=true] .sm-lesson-target{animation:none!important}
</style>`;

const referenceStyle = `
.app[data-palette=green]{--bg:#f2f5f2;--surface:#fff;--ink:#132820;--muted:#50665a;--border:#dce7de;--accent:#12713c}
.app.dark[data-palette=green]{--bg:#13201b;--surface:#1d2d25;--ink:#f1f7f3;--muted:#b8c9bf;--border:#354e40;--accent:#9ae1ae}
.app[data-page=home] .sm-home{display:grid;gap:14px;grid-template-columns:minmax(0,1fr)}
.app[data-page=home] .sm-home>.sm-hero{grid-row:auto;grid-column:auto;position:relative;isolation:isolate;overflow:hidden;min-height:185px;display:flex;align-items:center;padding:22px;background:linear-gradient(110deg,#f8f4db,#e6f2ce);color:#102b1f}
.app[data-page=home] .sm-home>.sm-hero p{color:#294a35;margin:6px 0 15px}
.sm-hero::after{content:"";position:absolute;inset:0 0 0 auto;width:48%;z-index:-1;background:center right/contain no-repeat url("data:image/webp;base64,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")}
.sm-hero-copy{width:62%;position:relative}.sm-hero-copy h1{font-size:clamp(1.45rem,4cqw,2.5rem)}
.sm-panel{border-radius:19px;box-shadow:0 5px 18px #19382b0c}
.sm-panel h2{font-size:1.02rem}.sm-panel p{margin:0 0 12px;color:var(--muted)}
.sm-summary{display:grid;grid-template-columns:1fr 1fr;gap:8px}.sm-summary h2{grid-column:1/-1;margin-bottom:4px}
.sm-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,85px),1fr));gap:8px}
.sm-tile{border:1px solid var(--border);border-radius:13px;display:grid;place-items:center;align-content:center;gap:4px;padding:8px 5px;min-height:70px;min-width:0;color:var(--ink);background:var(--bg);text-align:center;overflow-wrap:anywhere}
.sm-tile:hover,.sm-tile:focus-visible{border-color:var(--accent)}.sm-tile strong{font-size:.82rem}.sm-tile small{font-size:.74rem}
.sm-tile-icon{width:34px;height:34px;display:grid;place-items:center;border-radius:10px;background:#dff1ec;color:#086645}
.sm-tile:nth-child(4n+2) .sm-tile-icon{background:#e1effc;color:#125aa4}.sm-tile:nth-child(4n+3) .sm-tile-icon{background:#fce9dd;color:#a5441c}.sm-tile:nth-child(4n) .sm-tile-icon{background:#eee7fe;color:#6945ae}
.sm-academy{background:linear-gradient(135deg,var(--surface),var(--soft))}
.app .sm-home-activity>.appearance-shortcuts .grid{grid-auto-columns:minmax(125px,46%)}
@container(max-width:599px){
 .sm-hero::after{width:46%;background-position:right bottom}
 .sm-actions .sm-tiles,.sm-stores .sm-tiles{display:grid;grid-auto-flow:column;grid-template-columns:none;grid-auto-columns:minmax(74px,24%);overflow:auto;padding:2px;scroll-snap-type:x proximity}
 .sm-tile{scroll-snap-align:start}
}
@container(min-width:600px) and (max-width:979px){
 .app[data-page=home] .sm-home{grid-template-columns:1fr 1fr}
 .app[data-page=home] .sm-home>.sm-hero,.sm-home>.sm-summary,.sm-home-activity{grid-column:1/-1}
 .sm-home>.sm-summary{grid-template-columns:auto 1fr 1fr;align-items:center}.sm-home>.sm-summary h2{grid-column:auto;padding-inline:4px}
 .sm-academy{grid-column:1/-1}
}
@container(min-width:980px){
 .app[data-page=home] .sm-home{grid-template-columns:minmax(0,1.55fr) minmax(0,1fr) minmax(0,1fr);align-items:stretch}
 .app[data-page=home] .sm-home>.sm-hero{grid-row:1;grid-column:1}
 .sm-home>.sm-summary{grid-row:1;grid-column:2;grid-template-columns:1fr}
 .sm-summary h2{grid-column:auto}
 .sm-home>.sm-actions{grid-row:1;grid-column:3}
 .sm-stores{grid-column:1/3}.sm-academy{grid-column:3}
 .app[data-palette=green]>nav{background:#103b2b;--muted:#e3f1e7;--appearance-on:#fff;--accent:#237e44}
 .app[data-palette=green]>nav button:hover{background:#22533f}
 .sm-actions .sm-tiles{grid-template-columns:repeat(2,minmax(0,1fr))}
 .app[data-page=home] .sm-home>.sm-hero{min-height:210px}
}
.sm-brand{display:flex;align-items:center;gap:8px;min-inline-size:0;max-inline-size:100%}.sm-brand ha-icon{display:grid;place-items:center;margin:0;padding:7px;border-radius:12px;background:#e2f2df;--mdc-icon-size:23px;color:#16723c}
.sm-brand-symbol{display:grid;place-items:center;flex:none}
.sm-brand-name{min-inline-size:0;overflow-wrap:anywhere}
.sm-brand-list-name{display:none}
.sm-brand-icon{width:36px;height:36px;flex:none;object-fit:contain}
.sm-brand-icon:not([hidden])+ha-icon{display:none}
.sm-header-search{display:none;align-items:center;grid-template-columns:auto minmax(0,1fr);gap:8px;max-width:610px;flex:1;background:var(--bg);border:1px solid var(--border);border-radius:12px;padding:0 9px;color:var(--muted)}
.sm-header-search input{border:none;background:none;width:100%;min-width:0}.sm-header-search:focus-within{outline:2px solid var(--accent)}
.sm-home-activity .home-section{border:1px solid var(--border);background:var(--surface);border-radius:19px;padding:13px;min-width:0}.sm-home-activity .home-section>h2{margin:0 0 12px}
.sm-home-activity .appearance-shortcuts{border:1px solid var(--border);background:var(--surface);border-radius:19px;padding:13px;margin:0}.sm-home-activity .appearance-shortcuts h2{margin:0 0 10px}
.sm-home .tile{box-shadow:0 4px 12px #19382b10}.sm-home .art{aspect-ratio:1.6;background:linear-gradient(140deg,var(--bg),var(--surface))}
.sm-home .art img{object-fit:contain;padding:7px}.sm-home .tile .body{padding:10px}
.sm-stores .sm-tile:nth-child(4n+1),.sm-actions .sm-tile:nth-child(4n+1){background:color-mix(in srgb,var(--surface) 86%,#81c5ec)}
.sm-stores .sm-tile:nth-child(4n+2),.sm-actions .sm-tile:nth-child(4n+2){background:color-mix(in srgb,var(--surface) 86%,#eca1b5)}
.sm-stores .sm-tile:nth-child(4n+3),.sm-actions .sm-tile:nth-child(4n+3){background:color-mix(in srgb,var(--surface) 86%,#ffc792)}
.sm-stores .sm-tile:nth-child(4n),.sm-actions .sm-tile:nth-child(4n){background:color-mix(in srgb,var(--surface) 86%,#b7a2f0)}
@container(max-width:599px){.app[data-page]>nav button.sm-more{display:grid;gap:5px}.sm-home .sm-actions{grid-row:4}.sm-home [data-section=added]{grid-row:1}.sm-home-activity{display:grid;gap:12px}}
@container(min-width:600px){.sm-header-search{display:grid}.app .sm-home-activity>.appearance-shortcuts .grid{grid-auto-columns:auto}}

.sm-mobile-count{display:none}
.sm-summary .sm-tile small{font-size:1rem;font-weight:750;color:var(--ink)}
@container(max-width:599px){
 .sm-home .sm-summary{display:none}.sm-home .sm-stores{grid-row:2}.sm-home .sm-actions{grid-row:3}
 .sm-home .sm-home-activity{grid-row:4}.sm-home .sm-academy{grid-row:5}
 .sm-mobile-count{display:flex;align-items:center;gap:7px;margin:8px 0 10px;color:#103b2b}
 .sm-mobile-count ha-icon{color:#16723c}.sm-home>.sm-stores .sm-tiles{grid-auto-columns:minmax(74px,23%);gap:5px}
}
@container(min-width:980px){
 .sm-home .sm-stores{grid-row:2;grid-column:1}
 .sm-home .sm-academy{grid-row:2;grid-column:3}
 .sm-home .sm-home-activity{display:contents}
 .sm-home .sm-home-activity>[data-section=added]{grid-row:2;grid-column:2}
 .sm-home .sm-home-activity>.appearance-shortcuts{grid-column:1/-1;grid-row:3}
 .sm-home .sm-home-activity>.home-section:not([data-section=added]){grid-column:span 1}
 .sm-home [data-section=added]{max-height:260px;overflow:auto}
}

#wallet-cards{grid-template-columns:repeat(auto-fill,minmax(min(100%,245px),1fr))}
.wallet-card .wallet-art{min-height:106px;background:linear-gradient(135deg,var(--soft),var(--surface))}
.wallet-card .body>.btn{justify-self:stretch}.wallet-card .actions .btn{min-height:44px}
dialog.wallet-editor{width:min(94%,620px)}.wallet-editor textarea{font:inherit;color:inherit;background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:9px;width:100%;resize:vertical}
.wallet-form-fields{display:grid;gap:12px}.wallet-form-fields label{min-width:0}
@container(min-width:600px){.wallet-form-fields{grid-template-columns:1fr 1fr}}
.wallet-code canvas{width:auto;height:auto;max-width:min(96%,920px);max-height:58dvh;object-fit:contain}
.wallet-code canvas[data-square=true]{width:min(72dvw,56dvh,540px);height:auto}
.wallet-render-status{text-align:center}

`;

const compactShoppingStyle = `<style>
.app.sm-redesign{border-radius:19px;min-width:0}
.app.sm-redesign>header{padding:12px 16px;min-width:0;border-bottom:1px solid var(--border);background:var(--surface)}
.app.sm-redesign>header .sm-brand{font-size:1.16rem;letter-spacing:-.025em}
.app.sm-redesign[data-page=shopping] .sm-header-search{display:none}
.app.sm-redesign>nav{background:var(--surface);gap:6px}
.app.sm-redesign>nav button{border-radius:10px;transition:background-color .16s,color .16s,transform .16s}
.app.sm-redesign>nav button:active,.sm-compact button:active{transform:translateY(1px)}
.app.sm-redesign>nav button.sm-more{display:inline-flex}
.app.sm-redesign>nav button.mobile-search{display:none}
.app.sm-redesign[data-page=shopping]>main{min-width:0;padding:clamp(8px,2.7cqw,23px)}
.sm-compact{margin:auto;max-width:690px;container-type:inline-size}
.sm-compact .sm-list-box{padding:clamp(9px,3cqw,23px);background:var(--surface);border:1px solid var(--border);border-radius:17px}
.sm-compact .sm-list-head{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px}
.sm-compact h1{margin:0;font-size:clamp(1.3rem,5cqw,1.9rem);letter-spacing:-.035em}
.sm-compact h1 small{display:inline-block;margin-inline-start:7px;color:var(--muted);font-size:.73em;font-weight:500}
.sm-compact .sm-list-select{flex:0 1 auto;max-width:100%;min-width:0;font:inherit;color:var(--ink);background:var(--bg);border:1px solid var(--border);border-radius:10px;min-height:40px;padding:5px 9px}
.sm-compact .sm-quick-add{display:flex;gap:7px;align-items:center;margin-top:12px}
.sm-compact .sm-quick-add input{width:100%;min-width:0;flex:1;min-height:44px;padding:8px 11px;border:1px solid var(--border);border-radius:11px;background:var(--bg);color:var(--ink);font:inherit}
.app .sm-clear-review{max-block-size:min(42vh,19rem);overflow:auto;overscroll-behavior:contain;padding:8px 10px;border:1px solid var(--border);border-radius:8px;background:var(--bg)}
.app .sm-clear-review h3{font-size:.92rem;margin:5px 0}
.app .sm-clear-review ul{margin:0 0 8px;padding:0;list-style:none}
.app .sm-clear-review li{display:flex;justify-content:space-between;gap:12px;padding:3px 0;overflow-wrap:anywhere}
.app .sm-clear-review li span:last-child{white-space:nowrap;color:var(--muted)}
.app #sm-clear-main button[type=submit]{background:#9c263b;border-color:#9c263b;color:#fff}
.app #sm-clear-main button[type=submit]:hover{background:#822033;border-color:#822033}
.sm-compact .sm-main-clear{display:flex;justify-content:flex-end;margin-top:7px}
.sm-compact .sm-main-clear button{min-height:34px;padding:4px 9px;font-size:.8rem}
.sm-compact :is(.sm-main-clear button,.sm-product-buttons button[data-do=compact-remove]){color:var(--sm-down);border-color:color-mix(in srgb,var(--sm-down) 35%,var(--border))}
.sm-compact :is(.sm-main-clear button,.sm-product-buttons button[data-do=compact-remove]):enabled:hover{color:var(--sm-down);background:var(--sm-down-bg);border-color:var(--sm-down)}
.sm-compact .sm-suggestions{display:grid;gap:2px;padding:4px;margin-top:4px;background:var(--surface);border:1px solid var(--border);border-radius:9px;box-shadow:var(--shadow)}
.sm-compact .sm-suggestions[hidden]{display:none}
.sm-compact .sm-suggestions button{display:flex;justify-content:space-between;align-items:center;text-align:start;gap:8px;min-height:36px;padding:4px 8px;border:0;border-radius:6px;background:transparent;color:var(--ink);font:inherit;cursor:pointer}
.sm-compact .sm-suggestions button span{min-width:0;overflow-wrap:anywhere}
.sm-compact .sm-suggestions button small{color:var(--muted);text-align:end}
.sm-compact .sm-suggestions button:hover,.sm-compact .sm-suggestions button[aria-selected=true]{background:var(--soft);color:var(--accent)}
.sm-compact .sm-add-controls{display:flex;align-items:center;justify-content:flex-end;gap:5px;min-width:0}
.sm-compact .sm-add-controls .sm-add-qty[hidden]{display:none}
.sm-compact :is(.sm-draft-field,.sm-product-pack,.sm-product-store){display:inline-flex;align-items:center;gap:3px;max-width:100%;padding:2px 5px;border:1px solid color-mix(in srgb,var(--accent) 30%,var(--border));border-radius:8px;background:var(--soft);color:var(--accent);font:inherit;font-size:.78rem;font-weight:650}
.sm-compact .sm-draft-details,.sm-compact .sm-product-meta{display:flex;align-items:center;gap:4px;min-width:0}
.sm-compact .sm-draft-details:not(:has(select:not([hidden]))),.sm-compact .sm-draft-field:has(select[hidden]){display:none}
.sm-compact .sm-draft-field{min-width:0;min-height:37px}
.sm-compact .sm-draft-field select{min-width:0;max-width:7rem;width:auto;min-height:32px;margin:0;padding:0;border:0;background:transparent;color:inherit;font:inherit;text-overflow:ellipsis}
.sm-compact .sm-draft-field ha-icon,.sm-compact .sm-product-meta ha-icon{--mdc-icon-size:14px;flex:none}
.sm-compact .sm-product-meta{margin-block-start:2px;flex-wrap:wrap}
.sm-compact .sm-product-pack{min-height:24px;text-align:start}
.sm-compact button.sm-product-pack{cursor:pointer}
.sm-compact .sm-product-store{overflow-wrap:anywhere}
.sm-compact .sm-product-pack:hover{border-color:var(--accent)}
.sm-compact .sm-quick-add .btn{flex:none;min-height:44px}
.sm-compact .btn{border-radius:10px;font:inherit;transition:transform .16s,background-color .16s,border-color .16s;min-height:36px}
.sm-compact .btn:hover{border-color:var(--accent)}
.sm-compact .sm-cat{--sm-category-hue:220;--sm-category-saturation:14%;--sm-category-lightness:24%;--sm-category-ink:hsl(var(--sm-category-hue) var(--sm-category-saturation) var(--sm-category-lightness));display:flex;align-items:center;gap:5px;inline-size:fit-content;max-inline-size:100%;padding:2px 7px;margin:11px 0 3px;border-radius:7px;color:var(--sm-category-ink);background:color-mix(in srgb,var(--sm-category-ink) 10%,var(--surface));font-size:.8rem;font-weight:740;line-height:1.35;letter-spacing:0;text-transform:none;overflow-wrap:anywhere}
.app.dark .sm-compact .sm-cat{--sm-category-lightness:80%}
.sm-compact .sm-cat ha-icon{--mdc-icon-size:14px;flex:none}
:is(.sm-compact .sm-cat,.sm-fold-item)[data-category=meat]{--sm-category-hue:350;--sm-category-saturation:75%}
:is(.sm-compact .sm-cat,.sm-fold-item)[data-category=dairy]{--sm-category-hue:243;--sm-category-saturation:68%}
:is(.sm-compact .sm-cat,.sm-fold-item)[data-category=vegetables]{--sm-category-hue:138;--sm-category-saturation:72%}
:is(.sm-compact .sm-cat,.sm-fold-item)[data-category=bakery]{--sm-category-hue:31;--sm-category-saturation:85%}
:is(.sm-compact .sm-cat,.sm-fold-item)[data-category=drinks]{--sm-category-hue:194;--sm-category-saturation:80%}
:is(.sm-compact .sm-cat,.sm-fold-item)[data-category=seasonings]{--sm-category-hue:18;--sm-category-saturation:82%}
:is(.sm-compact .sm-cat,.sm-fold-item)[data-category=pantry]{--sm-category-hue:53;--sm-category-saturation:85%}
:is(.sm-compact .sm-cat,.sm-fold-item)[data-category=snacks]{--sm-category-hue:310;--sm-category-saturation:67%}
:is(.sm-compact .sm-cat,.sm-fold-item)[data-category=frozen]{--sm-category-hue:213;--sm-category-saturation:83%}
:is(.sm-compact .sm-cat,.sm-fold-item)[data-category=household]{--sm-category-hue:167;--sm-category-saturation:74%}
:is(.sm-compact .sm-cat,.sm-fold-item)[data-category=personal]{--sm-category-hue:276;--sm-category-saturation:65%}
.sm-compact .sm-product-row{display:flex;align-items:center;justify-content:space-between;gap:5px;padding:3px 0;min-height:44px;border-bottom:1px solid var(--border)}
.sm-compact .sm-product-row:last-child{border-bottom:0}
.sm-compact .sm-product-toggle{display:flex;align-items:center;justify-content:flex-start;gap:8px;flex:1;min-width:0;min-height:42px;background:transparent;border:1px solid transparent;color:inherit;text-align:start;padding:2px 0;cursor:pointer;font:inherit;border-radius:8px}
.sm-compact .sm-product-toggle:hover{color:var(--accent)}
.sm-compact .sm-tick{display:grid;place-items:center;flex:none;width:19px;height:19px;border:1px solid var(--muted);border-radius:5px;color:var(--accent)}
.sm-compact .sm-tick ha-icon{--mdc-icon-size:15px}
.sm-compact .sm-product-copy{display:grid;min-width:0;overflow-wrap:anywhere;font-weight:650}
.sm-compact .sm-product-copy small{color:var(--muted);font-weight:400;line-height:1.25}
.sm-compact .sm-thumb{width:32px;height:32px;flex:none;object-fit:contain;border-radius:6px;background:var(--bg)}
.sm-compact #sm-compact-rows{overflow-anchor:none}
.app[data-photo-size=larger] .sm-compact .sm-thumb{width:40px;height:40px}
.sm-compact .sm-product-row[data-done=true] .sm-product-copy{text-decoration:line-through;color:var(--muted)}
.sm-compact .sm-product-buttons{display:flex;align-items:center;gap:3px;flex:none}
.sm-compact .sm-product-buttons .btn{padding:4px 7px;min-width:35px}
.sm-compact .sm-count{font-variant-numeric:tabular-nums;background:var(--bg);font-weight:650}
.sm-compact .sm-row-quantity{display:inline-flex;align-items:center;gap:4px}
.sm-compact .sm-qty-toggle{display:inline-flex;align-items:center;justify-content:center;gap:2px;min-height:36px;padding:2px 5px;color:var(--accent);background:var(--sm-tone);border:1px solid color-mix(in srgb,var(--accent) 38%,var(--border));border-radius:8px;font:inherit;white-space:nowrap;cursor:pointer}
.sm-compact .sm-qty-toggle .sm-count{color:inherit;background:none}
.sm-compact .sm-qty-toggle[aria-expanded=true]{border-color:var(--accent)}
.sm-compact .sm-qty-toggle ha-icon{--mdc-icon-size:14px}
.sm-compact .sm-row-steps{display:grid;gap:2px}
.sm-compact .sm-row-steps[hidden]{display:none}
.sm-compact .sm-row-steps button{display:grid;place-items:center;min-width:31px;min-height:22px;padding:0;border:1px solid currentColor;border-radius:6px;background:var(--sm-up-bg);color:var(--sm-up);cursor:pointer}
.sm-compact .sm-row-steps button[data-do=compact-qty-down]{background:var(--sm-down-bg);color:var(--sm-down)}
.sm-compact .sm-row-steps button:disabled{opacity:.42;cursor:default}
.sm-compact .sm-row-steps ha-icon{--mdc-icon-size:17px}
@media(pointer:coarse){.sm-compact .sm-qty-toggle{min-height:40px}.sm-compact .sm-row-steps button{min-width:36px;min-height:29px}}
.sm-compact .sm-completed{margin-top:12px;padding-top:5px;border-top:1px solid var(--border)}
.sm-compact .sm-completed summary{padding:8px 0;color:var(--muted);cursor:pointer}
.sm-compact .sm-shopping-status:not(:empty){margin:8px 0 0;color:var(--muted);display:flex;align-items:center;gap:6px}
.sm-compact .sm-shopping-status>ha-icon{--mdc-icon-size:19px;color:var(--accent);flex:none}
.sm-compact .sm-photo-sources{font-size:.7rem;color:var(--muted);margin-top:10px}
.sm-compact .sm-photo-sources a{color:inherit}
.app[data-density=compact] .sm-compact .sm-product-row{min-height:40px;padding-block:1px}
@container(max-width:599px){.app.sm-redesign>nav[data-compact-nav]{grid-template-columns:repeat(4,minmax(0,1fr));padding:5px}.app.sm-redesign>nav[data-compact-nav] button[data-do]{display:inline-flex;justify-content:center}.app.sm-redesign>nav[data-compact-nav] .mobile-search{display:none}}
@media(pointer:coarse){.sm-compact .sm-product-buttons .btn{min-width:42px;min-height:42px}}
.sm-compact .sm-product-row{display:grid;grid-template-columns:auto minmax(0,1fr) auto;column-gap:5px}
.sm-compact .sm-product-row:has(.sm-product-art){grid-template-columns:auto auto minmax(0,1fr) auto}
.sm-compact .sm-product-toggle{justify-content:center;grid-column:1;width:38px;min-height:44px;padding:0;border-radius:8px}
.sm-compact .sm-product-art{grid-column:2;display:grid;place-items:center;width:var(--sm-art-size,40px);height:var(--sm-art-size,40px);padding:0;border:1px solid var(--border);border-radius:7px;background:var(--surface);overflow:hidden}
.sm-compact .sm-product-art ha-icon{--mdc-icon-size:18px;color:var(--accent)}
.sm-compact .sm-preview-thumb{cursor:zoom-in;transition:border-color .16s}
.sm-compact .sm-preview-thumb:enabled:hover{border-color:var(--accent)}
.sm-compact .sm-preview-thumb:disabled{cursor:default;opacity:1}
.sm-compact .sm-preview-thumb .sm-thumb{width:100%;height:100%;padding:1px;border-radius:0;background:#fff;object-fit:contain}
.sm-preview-thumb :is(.sm-thumb,.sm-photo-fallback){grid-area:1 / 1}
.sm-preview-thumb:not([data-photo-ready]) .sm-thumb{visibility:hidden}
.sm-preview-thumb .sm-photo-fallback{display:grid;place-items:center;inline-size:100%;block-size:100%}
.sm-preview-thumb[data-photo-ready] .sm-photo-fallback{visibility:hidden}
.sm-compact .sm-product-copy{grid-column:-3 / -2}
.sm-compact .sm-product-buttons{grid-column:-2 / -1}
.sm-compact #store-filter{border-color:var(--sm-list-color,var(--border));background:color-mix(in srgb,var(--sm-list-color,var(--accent)) 15%,var(--bg));max-width:min(100%,230px);text-overflow:ellipsis}
.sm-compact #store-filter option{color:var(--ink);background:var(--surface)}
.sm-compact #store-filter:focus-visible{outline:2px solid var(--sm-list-color,var(--accent));outline-offset:2px}
.sm-compact .sm-store-picker .sm-create-list[hidden],.sm-compact .sm-store-picker .sm-delete-list[hidden]{display:none}
.sm-compact .sm-store-picker .sm-create-list,.sm-compact .sm-store-picker .sm-delete-list{min-height:34px;padding:4px 8px;font-size:.78rem;white-space:nowrap}
.sm-compact .sm-store-picker .sm-delete-list{gap:4px;color:var(--sm-down);background:var(--sm-down-bg);border-color:color-mix(in srgb,var(--sm-down) 44%,var(--sm-down-bg))}
.sm-compact .sm-store-picker .sm-delete-list:hover{border-color:var(--sm-down);background:color-mix(in srgb,var(--sm-down) 12%,var(--sm-down-bg))}
.sm-compact .sm-store-picker .sm-delete-list ha-icon{--mdc-icon-size:15px}
.sm-compact .sm-store-picker{display:flex;align-items:center;gap:5px;flex-wrap:wrap;min-width:0}
.sm-compact .sm-store-link{font-size:.84rem;color:var(--accent);min-height:40px}
.sm-compact .sm-store-link[hidden]{display:none}
.app .sm-product-preview{width:min(92%,445px);max-height:calc(100dvh - 24px);overflow:auto}
.sm-product-preview p{color:var(--muted)}
.sm-product-preview .sm-preview-media{display:grid;place-items:center;min-height:145px;margin:10px 0;border-radius:12px;background:#fff;overflow:hidden}
.sm-product-preview .sm-preview-media img{display:block;width:100%;height:min(55vw,255px);object-fit:contain;padding:8px}
.sm-product-preview .sm-preview-media img[hidden]{display:none}
.sm-product-preview .sm-preview-media:has(img[hidden]){display:none}
.sm-product-preview .sm-preview-details{display:grid;gap:4px;margin:10px 0;color:var(--ink)}
.sm-product-preview .sm-preview-details small{color:var(--muted)}
.sm-product-preview .sm-preview-details a{color:var(--accent)}
@container(max-width:550px){.sm-compact{--sm-art-size:36px}.sm-compact .sm-product-row{min-height:50px}.sm-compact .sm-product-toggle{width:34px}.sm-compact .sm-product-buttons .btn{padding-inline:5px}}
.app[data-photo-size=larger] .sm-compact{--sm-art-size:44px}

.sm-compact .sm-qty-stepper{display:inline-grid;grid-template-columns:auto 30px;grid-template-rows:21px 21px;align-items:stretch;overflow:hidden;border-radius:9px;border:1px solid var(--border);background:var(--bg)}
.sm-compact .sm-qty-stepper .sm-count{display:grid;place-items:center;grid-column:1;grid-row:1/3;min-width:30px;padding:0 5px}
.sm-compact .sm-qty-stepper button{grid-column:2;min-width:0;min-height:0;display:grid;place-items:center;padding:0;background:var(--surface);color:var(--ink);border:0;border-inline-start:1px solid var(--border);border-radius:0}
.sm-compact .sm-qty-stepper button:first-of-type{grid-row:1;border-bottom:1px solid var(--border)}
.sm-compact .sm-qty-stepper button:last-of-type{grid-row:2}
.sm-compact .sm-qty-stepper button:focus-visible{outline-offset:-2px}
.sm-compact .sm-qty-stepper button:not(:disabled):hover{background:var(--soft);color:var(--accent)}
.sm-compact .sm-qty-stepper button:disabled{opacity:.35;cursor:default}
.sm-compact .sm-qty-stepper ha-icon{--mdc-icon-size:15px}
@media(pointer:coarse){.sm-compact .sm-qty-stepper{grid-template-columns:auto 39px;grid-template-rows:26px 26px}}
@container(max-width:580px){
  .sm-compact .sm-quick-add:has(.sm-draft-details select:not([hidden])){display:grid;grid-template-columns:minmax(0,1fr)}
  .sm-compact .sm-quick-add .sm-add-controls{justify-self:end}
  .sm-compact .sm-quick-add:has(.sm-draft-details select:not([hidden])) .sm-add-controls{justify-self:stretch}
  .sm-compact .sm-draft-details{margin-inline-end:auto}
  .sm-compact .sm-draft-field select{max-width:100%}
}
@container(max-width:340px){
  .sm-compact .sm-draft-field{padding-inline:3px}
  .sm-compact .sm-draft-field ha-icon{--mdc-icon-size:12px}
  .sm-compact .sm-add-controls{gap:4px}
  .sm-compact .sm-add-controls .sm-qty-stepper{grid-template-columns:auto 30px}
}

.sm-compact .sm-list-box{--sm-tone:color-mix(in srgb,var(--accent) 11%,var(--surface));--sm-up:#166c42;--sm-up-bg:#e3f5e9;--sm-down:#a0263b;--sm-down-bg:#fdebef;background:linear-gradient(155deg,var(--sm-tone),var(--surface) 42%);box-shadow:0 9px 27px #00000012}
.app.dark .sm-compact .sm-list-box{--sm-up:#a0edb8;--sm-up-bg:#1e432e;--sm-down:#ffadbb;--sm-down-bg:#4a2531}
.sm-compact h1 small{padding:3px 9px;line-height:1.35;color:var(--accent);background:var(--sm-tone);border:1px solid color-mix(in srgb,var(--accent) 25%,var(--border));border-radius:99px;vertical-align:middle;font-weight:750}
.sm-compact .sm-product-row{padding-inline:4px;transition:background .17s ease}
.sm-compact .sm-product-row:hover{background:color-mix(in srgb,var(--accent) 6%,transparent);border-radius:7px}
.sm-compact .sm-qty-stepper :is(button[data-do=compact-qty-up],button[data-do=compact-draft-qty-up]){color:var(--sm-up);background:var(--sm-up-bg)}
.sm-compact .sm-qty-stepper :is(button[data-do=compact-qty-down],button[data-do=compact-draft-qty-down]){color:var(--sm-down);background:var(--sm-down-bg)}
.sm-compact .sm-qty-stepper button:not(:disabled):hover{filter:brightness(1.07)}
.sm-compact .sm-qty-stepper button:disabled{opacity:.48}
.sm-compact .sm-trip-progress{margin-top:12px;padding:10px 11px 8px;border:1px solid color-mix(in srgb,var(--accent) 20%,var(--border));border-radius:12px;background:var(--sm-tone)}
.sm-compact .sm-trip-progress[hidden],.sm-compact .sm-trip-reset[hidden]{display:none}
.sm-compact .sm-trip-top,.sm-compact .sm-trip-bottom{display:flex;justify-content:space-between;align-items:center;gap:7px;flex-wrap:wrap;font-size:.82rem}
.sm-compact .sm-trip-top strong,.sm-compact .sm-trip-percent{color:var(--accent);font-weight:750;font-variant-numeric:tabular-nums}
.sm-compact .sm-trip-bottom{color:var(--muted);min-height:25px;margin-top:3px}
.sm-compact .sm-trip-track{height:8px;margin-top:7px;border-radius:99px;background:color-mix(in srgb,var(--accent) 16%,var(--surface));overflow:hidden}
.sm-compact .sm-trip-fill{display:block;height:100%;width:100%;border-radius:inherit;background:linear-gradient(90deg,var(--accent),color-mix(in srgb,var(--accent) 65%,#4ade80));transform:scaleX(0);transform-origin:left center;transition:transform .55s cubic-bezier(.22,1,.36,1)}
.sm-compact .sm-trip-reset{min-height:25px;padding:2px 6px;font-size:inherit;background:none;color:var(--accent);white-space:normal}

.sm-compact .sm-trip-progress[data-finished=true]{background:color-mix(in srgb,var(--sm-up) 13%,var(--surface));border-color:color-mix(in srgb,var(--sm-up) 48%,var(--border))}
.sm-compact .sm-trip-progress[data-finished=true] .sm-trip-top strong,.sm-compact .sm-trip-progress[data-finished=true] .sm-trip-percent,.sm-compact .sm-trip-progress[data-finished=true] .sm-trip-undo{color:var(--sm-up)}
.sm-compact .sm-trip-progress[data-finished=true] .sm-trip-fill{background:linear-gradient(90deg,#158343,#4ade80)}
.sm-compact .sm-trip-countdown{font-variant-numeric:tabular-nums}
.sm-compact .sm-trip-actions{display:flex;align-items:center;flex-wrap:wrap;gap:5px}
.sm-compact .sm-trip-countdown[hidden],.sm-compact .sm-trip-undo[hidden],.sm-compact .sm-trip-left[hidden]{display:none}

.sm-compact .sm-tick{position:relative;width:21px;height:21px;border:1px solid color-mix(in srgb,var(--muted) 78%,var(--border));border-radius:7px;background:var(--surface);transition:background .18s,border-color .18s,color .18s,transform .18s}
.sm-compact .sm-product-toggle:not([aria-pressed=true]):hover .sm-tick{border-color:var(--sm-up);background:var(--sm-up-bg)}
.sm-compact .sm-product-toggle:active .sm-tick{transform:scale(.89)}
.sm-compact .sm-product-row[data-done=true]{margin-block:4px;border:1px solid color-mix(in srgb,var(--sm-up) 21%,var(--border));border-radius:10px;background:color-mix(in srgb,var(--sm-up) 8%,var(--surface))}
.sm-compact .sm-product-row[data-done=true] .sm-tick{border-color:var(--sm-up);background:var(--sm-up-bg);color:var(--sm-up);box-shadow:0 0 0 2px color-mix(in srgb,var(--sm-up) 10%,transparent)}
.sm-compact .sm-product-row[data-done=true] .sm-product-copy{text-decoration:none;color:var(--ink);font-weight:560}
.sm-compact .sm-product-row[data-done=true] .sm-count{padding:3px 6px;border-radius:7px;color:var(--sm-up);background:var(--sm-up-bg);white-space:nowrap}
.sm-compact .sm-completed>summary{color:var(--sm-up);font-weight:650}
.sm-compact .sm-trip-countdown{padding:3px 8px;border-radius:7px;background:var(--sm-up-bg);color:var(--sm-up)}

.app.sm-redesign>nav[hidden]{display:none}
@container(max-width:979px){.app.sm-redesign>nav[data-compact-nav]{grid-template-columns:repeat(var(--sm-nav-cols,2),minmax(0,1fr))}}
@container(min-width:980px){.app.sm-redesign[data-only-shopping=true]{grid-template-columns:minmax(0,1fr)}.app.sm-redesign[data-only-shopping=true]>main{grid-column:1}}

.app.sm-redesign[data-card-size=standard]{max-inline-size:620px}
.app.sm-redesign[data-card-size=small]{display:block;max-inline-size:420px;padding:0;border-radius:var(--ha-card-border-radius,15px)}
.app.sm-redesign[data-card-size=small]>header{min-height:0;padding:7px 11px;gap:6px;flex-wrap:wrap}
.app.sm-redesign[data-card-size=small]>header .sm-brand{font-size:1rem}
.app.sm-redesign[data-card-size=small]>header nav{display:flex;flex:0 1 auto;flex-wrap:wrap;gap:3px;padding:0;margin:0;border:0;background:transparent}
.app.sm-redesign[data-card-size=small]>header nav[hidden]{display:none}
.app.sm-redesign[data-card-size=small]>header nav button{display:inline-flex;align-items:center;justify-content:center;min-height:36px;padding:5px 8px;gap:4px;border-radius:8px;font-size:.8rem;white-space:normal}
.app.sm-redesign[data-card-size=small]>header nav button ha-icon{display:none}
.app.sm-redesign[data-card-size=small][data-page=shopping]>header .actions{display:none}
.app.sm-redesign[data-card-size=small]>main{padding:10px 11px;min-width:0}
.app.sm-redesign[data-card-size=small] .sm-list-box{border:0;background:transparent;border-radius:0;padding:0}
.app.sm-redesign[data-card-size=small] .sm-list-head h1{font-size:.98rem;letter-spacing:normal}
.app.sm-redesign[data-card-size=small] .sm-quick-add{margin-top:7px;flex-wrap:wrap}
.app.sm-redesign[data-card-size=small] .sm-quick-add input{flex-basis:100px;width:auto}
.app.sm-redesign[data-card-size=small] .sm-list-select{min-height:34px;padding:3px 5px;font-size:.8rem}
.app.sm-redesign[data-card-size=small] .sm-cat{margin-top:7px}
.app.sm-redesign[data-card-size=small] .sm-rows-toggle{width:100%;margin-top:6px}

.app.sm-redesign[data-shopping-folded=true]{display:block;padding-bottom:0}
.app.sm-redesign[data-shopping-folded=true]>header{min-height:0;padding:7px 11px;gap:6px;flex-wrap:wrap}
.app.sm-redesign[data-shopping-folded=true]>header .sm-brand{font-size:1rem;flex:1 1 min(100%,8rem)}
.app[data-page=shopping] .sm-brand-card-name{display:none}
.app[data-shopping-folded=true] .sm-brand-list-name{display:block}
.app.sm-redesign[data-shopping-folded=true]>header nav,.app.sm-redesign[data-shopping-folded=true]>nav,.app.sm-redesign[data-shopping-folded=true]>header .actions,.app.sm-redesign[data-shopping-folded=true]>main .busy{display:none}
.app.sm-redesign[data-shopping-folded=true]>main{min-height:0;padding:7px 10px 9px}
.app.sm-redesign[data-shopping-folded=true]>main>.view{animation:none}
.app.sm-redesign[data-mini-preview]{border-radius:var(--ha-card-border-radius,12px);background:var(--ha-card-background,var(--card-background-color,#fff));color:var(--primary-text-color);border:var(--ha-card-border-width,1px) solid var(--ha-card-border-color,var(--divider-color))}
.app.sm-redesign[data-mini-preview]>main,.app.sm-redesign[data-mini-preview]>header>:not(.sm-mini-open){display:none}
.app.sm-redesign[data-mini-preview]>header{display:block;padding:0;background:none;border:0}
.sm-mini-open{box-sizing:border-box;display:grid;grid-template-columns:30px minmax(0,1fr) 16px;align-items:center;gap:9px;width:100%;min-height:46px;padding:6px 10px;border:0;background:none;color:inherit;text-align:start;font:inherit;cursor:pointer}
.sm-mini-open[hidden]{display:none}
.sm-mini-open:focus-visible{outline:2px solid var(--primary-color);outline-offset:-3px;border-radius:inherit}
.sm-mini-icon{display:grid;place-items:center;width:30px;height:30px;border-radius:50%;--mdc-icon-size:18px;color:var(--secondary-text-color);background:color-mix(in srgb,currentColor 13%,transparent)}
.sm-mini-open[data-has-products] .sm-mini-icon{color:var(--sm-mini-icon-color)}
.sm-mini-copy{display:flex;align-items:baseline;gap:4px 8px;min-width:0}
.sm-mini-copy strong{flex:none;font-size:.91rem}
.sm-mini-summary{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:.82rem;color:var(--secondary-text-color)}
.sm-mini-open>ha-icon{--mdc-icon-size:16px;color:var(--secondary-text-color)}
@media(max-width:640px){.app[data-page=shopping]>main>.view{animation:none}}
.app.sm-redesign[data-fold-style] .sm-fold-preview[hidden],.app.sm-redesign[data-fold-style] .sm-full-shopping[hidden],.app.sm-redesign[data-fold-style] .sm-fold-header [hidden],.sm-fold-preview [hidden]{display:none}
.sm-fold-header{display:flex;gap:4px;align-items:center;flex-wrap:wrap;margin-inline-start:auto;min-inline-size:0;max-inline-size:100%}
.app.sm-redesign .sm-fold-header .btn,.app.sm-redesign .sm-fold-preview .btn{font-size:.76rem;min-height:32px;padding:3px 8px}
.sm-fold-preview{--sm-fold-accent:var(--accent);position:relative;display:grid;gap:6px;min-inline-size:0}
.app[data-fold-color=blue]{--sm-fold-custom:light-dark(#2353aa,#aec8ff)}
.app[data-fold-color=purple]{--sm-fold-custom:light-dark(#674298,#d8baff)}
.app[data-fold-color=green]{--sm-fold-custom:light-dark(#216345,#a6e4bc)}
.app[data-fold-color=neutral]{--sm-fold-custom:var(--muted)}
.app.dark[data-fold-color=blue]{--sm-fold-custom:#aec8ff}
.app.dark[data-fold-color=purple]{--sm-fold-custom:#d8baff}
.app.dark[data-fold-color=green]{--sm-fold-custom:#a6e4bc}
.sm-fold-preview::before{content:'';position:absolute;inset:-8px 4% auto;block-size:1px;background:linear-gradient(90deg,transparent,var(--sm-fold-custom,var(--sm-fold-accent)),transparent);opacity:.5;pointer-events:none}
.sm-fold-tools{display:flex;align-items:center;justify-content:flex-end;gap:4px;flex-wrap:wrap;min-inline-size:0;max-inline-size:100%}
.app.sm-redesign .sm-fold-open{--sm-open-default:#125d4a;--sm-open-ink:var(--sm-fold-custom,var(--sm-open-default));max-inline-size:100%;color:var(--sm-open-ink);background:color-mix(in srgb,var(--sm-open-ink) 16%,var(--surface));border:1px solid color-mix(in srgb,var(--sm-open-ink) 60%,var(--surface));font-weight:750;white-space:normal;overflow-wrap:anywhere}
.app.sm-redesign.dark .sm-fold-open{--sm-open-default:#8fe0c7}
.app.sm-redesign .sm-fold-open:hover{background:color-mix(in srgb,var(--sm-open-ink) 23%,var(--surface))}
.sm-fold-header .btn ha-icon,.sm-fold-open ha-icon{--mdc-icon-size:15px}
@media(prefers-reduced-motion:no-preference){
  .app[data-fold-idle-motion]:not([data-reduce-motion=true]) .sm-fold-open ha-icon{animation:sm-fold-icon-lift 9s ease-in-out infinite}
}
@keyframes sm-fold-icon-lift{
  0%,15%,100%{transform:translateY(0)}
  7%{transform:translateY(-3px)}
}
.sm-fold-items{list-style:none;display:grid;gap:4px;padding:0;margin:0;min-inline-size:0}
.sm-fold-items[data-paged]{touch-action:pan-y pinch-zoom;overflow-anchor:none;overflow:clip;overflow-clip-margin:2px}
.sm-fold-pager{display:flex;justify-content:center;align-items:center;gap:8px;color:var(--muted);font-size:.74rem}
.sm-fold-pager[hidden],.sm-fold-pager button[hidden],.sm-fold-menu[hidden]{display:none}
.sm-fold-pager button,.sm-fold-menu summary{display:grid;place-items:center;min-width:34px;min-height:32px;color:var(--ink);background:var(--surface);border:1px solid var(--border);border-radius:8px;padding:0;cursor:pointer}
.sm-fold-pager button:disabled{opacity:.35;cursor:default}
.sm-fold-pager button ha-icon,.sm-fold-menu summary ha-icon{--mdc-icon-size:16px}
.sm-fold-menu{position:relative}
.sm-fold-menu summary{list-style:none}
.sm-fold-menu summary::-webkit-details-marker{display:none}
.sm-fold-menu button{position:absolute;z-index:2;inset-inline-end:0;top:calc(100% + 3px);inline-size:max-content;max-inline-size:65vw;background:var(--surface);box-shadow:var(--shadow)}
@media(pointer:coarse){.sm-fold-pager button,.sm-fold-menu summary{min-width:40px;min-height:40px}}
.app[data-fold-style=rows] .sm-fold-items[data-paged]{--sm-fold-row-height:calc(var(--sm-fold-check-size) + 6px);grid-auto-rows:var(--sm-fold-row-height);align-content:start}
.app[data-fold-style=rows] .sm-fold-items[data-rotating-two]{min-block-size:calc(2 * var(--sm-fold-row-height) + 4px)}
.sm-fold-item{--sm-category-hue:220;--sm-category-saturation:14%;--sm-fold-ink:var(--sm-fold-custom,hsl(var(--sm-category-hue) var(--sm-category-saturation) 24%));--sm-fold-fill:color-mix(in srgb,var(--sm-fold-ink) 10%,var(--surface));display:flex;align-items:center;gap:5px;min-inline-size:0;padding:3px 5px;border-radius:8px;color:var(--sm-fold-ink);background:var(--sm-fold-fill);font-size:.79rem;font-weight:650}
.app.dark .sm-fold-item{--sm-fold-ink:var(--sm-fold-custom,hsl(var(--sm-category-hue) var(--sm-category-saturation) 82%))}
.app[data-fold-style=rows] .sm-fold-item{border-inline-start:3px solid color-mix(in srgb,var(--sm-fold-ink) 62%,var(--surface));background:linear-gradient(90deg,var(--sm-fold-fill),color-mix(in srgb,var(--sm-fold-fill) 30%,var(--surface)))}
.sm-fold-icon{display:grid;place-items:center;flex:none;--mdc-icon-size:15px;min-inline-size:18px}
.app[data-fold-style=rows] .sm-fold-product{order:1}
.app[data-fold-style=rows] .sm-fold-quantity{order:2}
.app[data-fold-style=rows] .sm-fold-check{order:3}
.sm-fold-quantity{font-size:.69rem;flex:none;white-space:nowrap}
.sm-fold-product{min-inline-size:0;overflow-wrap:anywhere;flex:1}
.sm-fold-items[data-rotating] .sm-fold-product{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.sm-fold-items{--sm-fold-check-size:30px}
.sm-fold-check{height:var(--sm-fold-check-size);width:var(--sm-fold-check-size);flex:none;display:grid;place-items:center;border:0;border-radius:6px;color:inherit;background:transparent;cursor:pointer;padding:0}
.sm-fold-check span{width:15px;height:15px;border:1px solid currentColor;border-radius:4px}
.sm-fold-check:hover span,.sm-fold-check:focus-visible span{background:color-mix(in srgb,currentColor 20%,transparent)}
.sm-fold-empty,.sm-fold-message{margin:0;padding:2px 0;color:var(--muted);font-size:.79rem}
.app[data-fold-style=tiles] .sm-fold-items{grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
.app[data-fold-style=tiles] .sm-fold-items:not([data-rotating-two]):has(.sm-fold-item:only-child){grid-template-columns:minmax(0,1fr)}
.app[data-fold-style=tiles] .sm-fold-item{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-content:start;padding:5px 6px;border:1px solid color-mix(in srgb,var(--sm-fold-ink) 23%,var(--surface));border-radius:10px;background:radial-gradient(ellipse at top left,var(--sm-fold-fill),var(--surface))}
.app[data-fold-style=tiles] .sm-fold-items[data-paged] .sm-fold-item{grid-template-rows:25px auto;align-items:center}
.app[data-fold-style=tiles] .sm-fold-items[data-paged][data-checks] .sm-fold-item{grid-template-rows:var(--sm-fold-check-size) auto}
.app[data-fold-style=tiles] .sm-fold-icon{grid-column:1;grid-row:1;width:25px;height:25px;border-radius:7px;background:color-mix(in srgb,var(--sm-fold-ink) 11%,var(--surface))}
.app[data-fold-style=tiles] .sm-fold-quantity{grid-column:2;grid-row:1;text-align:end}
.app[data-fold-style=tiles] .sm-fold-check{grid-column:3;grid-row:1}
.app[data-fold-style=tiles] .sm-fold-product{grid-column:1/-1;grid-row:2}
@media(pointer:coarse){.sm-fold-items{--sm-fold-check-size:42px}.app.sm-redesign .sm-fold-header .btn,.app.sm-redesign .sm-fold-preview .btn{min-height:38px}}
</style>`;


const SHOPPING_CATEGORIES={
  "meat": [
    "Mięso i ryby",
    "Meat & fish"
  ],
  "dairy": [
    "Nabiał i jajka",
    "Dairy & eggs"
  ],
  "vegetables": [
    "Owoce i warzywa",
    "Fruit & vegetables"
  ],
  "bakery": [
    "Pieczywo",
    "Bakery"
  ],
  "drinks": [
    "Napoje",
    "Drinks"
  ],
  "seasonings": [
    "Przyprawy i sosy",
    "Seasonings & sauces"
  ],
  "pantry": [
    "Produkty suche i konserwy",
    "Pantry staples"
  ],
  "snacks": [
    "Przekąski i słodycze",
    "Snacks & sweets"
  ],
  "frozen": [
    "Mrożonki",
    "Frozen food"
  ],
  "household": [
    "Dom i środki czystości",
    "Household & cleaning"
  ],
  "personal": [
    "Higiena osobista",
    "Personal care"
  ]
};
const SHOPPING_CATEGORY_ICONS={"meat":"mdi:food-steak","dairy":"mdi:egg-outline","vegetables":"mdi:carrot","bakery":"mdi:bread-slice-outline","drinks":"mdi:cup-water","seasonings":"mdi:shaker-outline","pantry":"mdi:food-variant","snacks":"mdi:cookie-outline","frozen":"mdi:snowflake","household":"mdi:spray-bottle","personal":"mdi:toothbrush","other":"mdi:shape-outline"};
const SHOPPING_CATEGORY_ALIASES={"meat-fish":"meat","fish":"meat","meat-and-fish":"meat","mieso":"meat","mieso-i-ryby":"meat","dairy-eggs":"dairy","eggs":"dairy","nabial":"dairy","nabial-i-jajka":"dairy","fruit-vegetables":"vegetables","fruit":"vegetables","owoce-i-warzywa":"vegetables","warzywa":"vegetables","vegetables-fruit":"vegetables","warzywa-i-owoce":"vegetables","pieczywo":"bakery","beverages":"drinks","napoje":"drinks","spices":"seasonings","przyprawy":"seasonings","sauces":"seasonings","canned-packaged":"pantry","snacks-sweets":"snacks","frozen-food":"frozen","mrozonki":"frozen","personal-care":"personal","cleaning":"household"};
const SHOPPING_CATEGORY_PHRASES=[
  ["household",/\b(mycia (podlog|szyb|naczyn|toalet\w*)|cleaning cloths?)\b/],
  ["personal",/\b(roll on deodorant|electric razor|make up remover|eye cream|body scrub)\b/],
  ["snacks",/\b(chewing gum|fruit leather|chocolate covered \w+)\b/],
  ["drinks",/\b(bubble tea|peppermint tea|herbata mrozona)\b/],
  ["vegetables",/\b(sugar snap peas|fresh green beans|sweetcorn cobs?)\b/],
  ["pantry",/\b(dried (chickpeas?|beans?|mushrooms?)|beans? in tomato sauce|self raising flour)\b/],
  ["household",/\b(foli\w* aluminiow\w*|work\w* sniadaniow\w*|rekawic\w* gumow\w*)\b/],
  ["snacks",/\b(prazon\w* orzech\w*|prazon\w* migdal\w*)\b/],
  ["household",/\b(do (prania|naczyn|zmywark\w*|szyb|podlog|toalet\w*|czyszczenia)|na smieci|plyn do plukania tkanin|washing up liquid|washing powder|laundry|fabric (conditioner|softener)|dishwasher|bin (liner\w*|bag\w*)|rubbish (sack\w*|bag\w*)|(glass|floor|surface|toilet|oven) cleaner|surface wipes|rubber gloves|air freshener|dish sponge|scrubbing brush|cling film|(aluminium|aluminum) foil|papier do pieczenia|baking paper|freezer bags?|toilet (roll|paper)|kitchen roll|dish soap|microfib\w* cloth\w*)\b/],
  ["personal",/\b(do (zebow|plukania ust|wlosow|goleni\w*|rak|ciala|twarzy|paznokci|kapieli)|zel pod prysznic|nic dentystyczna|wkladki higieniczne|krem przeciwsloneczn\w*|pomadk\w* ochronn\w*|wacik\w* kosmetyczn\w*|plyn micelarn\w*|patyczk\w* higieniczn\w*|body (wash|lotion|cream)|shower gel|dental floss|mouthwash|hair conditioner|sanitary pads?|panty liners?|hand cream|sun cream|shaving foam|cotton (pads?|buds?)|micellar water|lip balm|nail polish|facial cleanser)\b/],
  ["drinks",/\b(mrozon\w* (herbat\w*|kaw\w*)|kakao do picia|kwas chlebow\w*|ginger ale|lemon cordial|blackcurrant squash|apple cider|hot chocolate drink)\b/],
  ["frozen",/\b(z zamrazark\w*|sorbet\w*|ice loll\w*)\b/],
  ["bakery",/\b(pain au chocolat|soda bread|milk rolls?|cheese scones?|flour tortillas?)\b/],
  ["pantry",/\b((tinned|canned) \w+|\w+ w puszce|pestk\w* dyni|proszek do pieczenia|bread flour|split peas?|baking powder|bicarbonate of soda|olive oil|sunflower oil|golden syrup)\b/],
  ["seasonings",/\b(lisc\w* laurow\w*|ziele angielsk\w*|galk\w* muszkatolow\w*|pasta curry|koperek suszon\w*|(onion|garlic|curry) powder|mixed herbs?|dried rosemary|chilli flakes?|garam masala|bay leaves?|salad dressing|tomato ketchup)\b/],
  ["snacks",/\b(paluszki solon\w*|guma do zucia|prazon\w* kukurydz\w*|milk chocolate|salt and vinegar crisps|cheese crackers?|fruit gummies|trail mix|roasted (cashews?|almonds?)|snack pretzels?|rice crackers?)\b/],
  ["dairy",/\b((duck|quail|goose) eggs?)\b/],
  ["vegetables",/\b(runner beans?|rocket leaves?)\b/],
  ["meat",/\b(sea bass|black pudding)\b/],
  ["drinks",/^(sok\w*\b)|\b(juice|cola|fanta|sprite|pepsi)\b/],
  ["frozen",/\b(ice cream|frozen|mrozon\w*|mrozony|mrozona|mrozone)\b/],
  ["dairy",/\b(plant milk|oat milk|almond milk|soya milk|soy milk|chocolate milk|maslanka|mlek\w* (owsian|sojow|migdal|kokos)\w*)\b/],
  ["drinks",/\b(coca cola|energy drink|iced tea|iced coffee|sparkling water|wod\w* smakow\w*)\b/],
  ["pantry",/\b(coconut milk|butter beans|peanut butter|maslo orzechowe|mlek\w* kokos\w* w puszce|tinned (tuna|tomato\w*|beans?)|canned (tuna|tomato\w*|beans?)|tunczyk w puszce|pomidory w puszce)\b/],
  ["seasonings",/\b(black pepper|white pepper|ground pepper|ground paprika|smoked paprika|papryk\w* (mielon|wedzon|slodk|ostr)\w*|sos do|olive oil spray|syrop do kawy)\b/],
  ["vegetables",/\b((bell|red|green|yellow) peppers?|sweet potato\w*)\b/],
  ["personal",/\b(past\w* do zebow|plyn do kapieli|body wash|shower gel)\b/],
  ["household",/\b(plyn do (naczyn|prania)|proszek do prania|papier toaletowy|washing up liquid|washing powder|laundry (detergent|pods)|toilet (paper|roll)|kitchen roll|dish soap)\b/]
];
const SHOPPING_CATEGORY_WORDS=[
  ["frozen",/^(?:mrozon\w*|mrozk\w*|frozen|lod(y|ow|ami)|ice-cream|sorbet\w*|mrozonk\w*|zamrozon\w*)$/],
  ["drinks",/^(?:picie|soda|sok(i|u|iem|ow)?|napoj\w*|wod(a|e|y|zie)|lemoniad\w*|cola|fanta|sprite|pepsi|kawa|kawy|kaw(e|ie)|herbat(a|e|y|ach|ka|ki|ke)|piwo|piwa|wino|wina|kompot\w*|juice|water|coffee|tea|drink\w*|lemonade|beer|wine|cider|kombucha|nektar(y|u|em|ow)?|szampan\w*|oranzad\w*|prosecco|whisk(e)?y|gin|brandy|rum|vodka|wodka|matcha|espresso|cappuccino|latte|herbat(a|e|y|ach|ka|ki|ke))$/],
  ["meat",/^(?:kurczak\w*|indyk\w*|mies(o|a|em|ne)|wolowin\w*|wieprzowin\w*|ryb(a|y|e|na|ny)|losos\w*|makrel\w*|tunczyk\w*|dorsz\w*|pstrag\w*|krewet\w*|szynk\w*|kielbas\w*|boczek|bekon|salami|schab\w*|stek\w*|chicken|turkey|beef|pork|lamb|duck|salmon|tuna|fish|cod|mackerel|trout|prawns?|shrimp|ham|bacon|sausages?|steaks?|mince|minced|wieprzow\w*|karp\w*|mintaj\w*|watrob\w*|ges(i|ia)?|kacz\w*|jagniec\w*|cielec\w*|parowk\w*|pasztet\w*|wedlin\w*|gammon|haddock|sardines?|anchov\w*|crab\w*|scallops?|mussels?|squid|veal|venison|goose|prosciutto|pepperoni|tilapia|oysters?|lobster|chorizo|mortadella|jeleni\w*)$/],
  ["dairy",/^(?:mlek\w*|jaj\w*|ser(y|a|ek|ki|em|ow)?|masl(o|a|em)|jogurt\w*|kefir\w*|smietan\w*|twarog\w*|margaryn\w*|mozzarella|cheddar|feta|milk|eggs?|cheese|butter|cream|yoghur?t\w*|margarine|halloumi|oscyp\w*|bryndz\w*|zolt\w*|serwatk\w*|buttermilk|ricotta|mascarpone|parmesan|brie|camembert|quark|yogur\w*|gouda|gruyere|emmental)$/],
  ["vegetables",/^(?:warzyw\w*|owoce|fruit|vegetables?|kapust\w*|sauerkraut|marchew\w*|marchewk\w*|marchwi|pomid\w*|ziemniak\w*|ogor\w*|papryk\w*|cebul\w*|czosn\w*|jabl\w*|banan\w*|grusz\w*|salat\w*|cytryn\w*|malin\w*|truskaw\w*|brokul\w*|kalafior\w*|groszek|szpinak\w*|winogron\w*|wisni\w*|pomarancz\w*|mandaryn\w*|awokado|cukini\w*|baklazan\w*|pieczark\w*|pietruszk\w*|rzodkiew\w*|burak\w*|cabbages?|carrots?|tomato(es)?|potato(es)?|onions?|garlic|apples?|bananas?|pears?|lettuce|cucumbers?|broccoli|cauliflower|peas|spinach|grapes?|raspberr(y|ies)|strawberr(y|ies)|blueberr(y|ies)|lemons?|oranges?|avocados?|courgettes?|aubergines?|mushrooms?|bruksel\w*|por(y|a|em|ow)?|koperk?\w*|seler\w*|batat\w*|borow\w*|czeresn\w*|sliw\w*|kiwi|brzoskw\w*|nektaryn\w*|arbuz\w*|ananas\w*|granat\w*|dyni\w*|asparagus|celeriac|turnips?|swede|parsnips?|fennel|watercress|plums?|nectarines?|blackberr\w*|redcurrants?|gooseberr\w*|watermelons?|mango\w*|peaches?|pineapples?|pumpkins?|leeks?|figs?|grapefruits?|grejpfrut\w*|rhubarb|rabarbar\w*|broccolini)$/],
  ["bakery",/^(?:chleb\w*|bulk\w*|bagiet\w*|pieczyw\w*|bajgl\w*|kajzer\w*|tost\w*|croissants?|bread|rolls?|buns?|brioche|bagels?|baguettes?|loaf|drozdzow\w*|chalk\w*|rogal\w*|bajgi\w*|precl\w*|precel|pit(a|ta|y)|naan|focaccia|ciabatta|obwarzan\w*|tortill\w*|knackebrod|muffins?|flatbreads?|crumpets?|breadsticks?|lavash|scones?|pretzels?|bagels?|croissant\w*)$/],
  ["seasonings",/^(?:przypraw\w*|vegeta|wegeta|pieprz\w*|sol|soli|kurkum\w*|cynamon\w*|oregano|bazyl\w*|tymian\w*|kumin|kminek|majeran\w*|wanili\w*|sos\w*|keczup\w*|ketchup|musztard\w*|majonez\w*|octu|ocet|spices?|seasonings?|cinnamon|turmeric|cumin|pepper|peppercorns?|salt|paprika|basil|thyme|sauces?|mustard|mayonnaise|vinegar|gozdzik\w*|kmin\w*|kolendr\w*|lubczy\w*|chrzan\w*|coriander|nutmeg|allspice|cardamom|cloves?|rosemary|tarragon|cayenne|oregano|sumac|zaatar|tajin|sriracha)$/],
  ["snacks",/^(?:chips\w*|czekolad\w*|ciastk\w*|baton\w*|slodycz\w*|cukierk\w*|orzeszk\w*|zelk\w*|nutella|chocolate|crisps|cookies?|biscuits?|sweets?|popcorn|chrupk\w*|migdal\w*|pistac\w*|krakers?\w*|herbatnik\w*|biszkopt\w*|wafel\w*|wafelk\w*|lizak\w*|draz\w*|piernicz\w*|chalw\w*|shortbread|gumm\w*|marshmallow\w*|toffees?|truffles?|flapjacks?|cashews?|cookies?|nougat)$/],
  ["pantry",/^(?:ryz\w*|makaron\w*|mak(a|i|e|ach|om)|kasz\w*|cukier|cukru|olej\w*|oliw\w*|konserw\w*|platk\w*|soczewic\w*|ciecierzyc\w*|fasol\w*|pasta|rice|flour|sugar|spaghetti|oats|cereal|lentils?|chickpeas?|beans?|skrobi\w*|musli|groch\w*|drozdz(e|y|ami)|cornflour|barley|bulgur|couscous|quinoa|oil|ghee|millet|muesli)$/],
  ["personal",/^(?:mydl\w*|szampon\w*|dezodorant\w*|toothpaste|toothbrush\w*|shampoo|soap|deodorant|cosmetics?|tampon\w*|antyperspirant\w*|antiperspirants?|podpask\w*|razors?|kosmetyk\w*|mouthwash|tampons?|sunscreen)$/],
  ["household",/^(?:papier\w*|detergent\w*|recznik\w*|chusteczk\w*|dishwasher|detergents?|tissues?|bleach|pods|odkamieniacz\w*|wybielacz\w*|scierk\w*|scierecz\w*|odswiezacz\w*|przepychacz\w*|descalers?|bleach|detergents?)$/]
];
const SHOPPING_SUGGESTIONS=[
  {"pl":"Kurczak","en":"Chicken","category":"meat","aliases":{"pl":["kurak"]}},
  {"pl":"Pierś z kurczaka","en":"Chicken breast","category":"meat"},
  {"pl":"Uda z kurczaka","en":"Chicken thighs","category":"meat"},
  {"pl":"Skrzydełka z kurczaka","en":"Chicken wings","category":"meat"},
  {"pl":"Mięso mielone","en":"Minced meat","category":"meat"},
  {"pl":"Wołowina","en":"Beef","category":"meat"},
  {"pl":"Wieprzowina","en":"Pork","category":"meat"},
  {"pl":"Indyk","en":"Turkey","category":"meat"},
  {"pl":"Schab","en":"Pork loin","category":"meat"},
  {"pl":"Żeberka wieprzowe","en":"Pork ribs","category":"meat"},
  {"pl":"Łosoś","en":"Salmon","category":"meat"},
  {"pl":"Dorsz","en":"Cod","category":"meat"},
  {"pl":"Makrela","en":"Mackerel","category":"meat"},
  {"pl":"Pstrąg","en":"Trout","category":"meat"},
  {"pl":"Krewetki","en":"Prawns","category":"meat"},
  {"pl":"Tuńczyk","en":"Tuna","category":"meat"},
  {"pl":"Szynka","en":"Ham","category":"meat"},
  {"pl":"Kiełbasa","en":"Sausages","category":"meat"},
  {"pl":"Boczek","en":"Bacon","category":"meat"},
  {"pl":"Kaczka","en":"Duck","category":"meat"},
  {"pl":"Jagnięcina","en":"Lamb","category":"meat"},
  {"pl":"Cielęcina","en":"Veal","category":"meat"},
  {"pl":"Makrela wędzona","en":"Smoked mackerel","category":"meat"},
  {"pl":"Małże","en":"Mussels","category":"meat"},
  {"pl":"Karp","en":"Carp","category":"meat"},
  {"pl":"Parówki","en":"Frankfurters","category":"meat"},
  {"pl":"Jajka","en":"Eggs","category":"dairy","aliases":{"pl":["jaja","jajko"],"en":["egg"]}},
  {"pl":"Jajka przepiórcze","en":"Quail eggs","category":"dairy"},
  {"pl":"Mleko","en":"Milk","category":"dairy","aliases":{"pl":["mleka"]}},
  {"pl":"Mleko owsiane","en":"Oat milk","category":"dairy"},
  {"pl":"Mleko migdałowe","en":"Almond milk","category":"dairy"},
  {"pl":"Mleko sojowe","en":"Soya milk","category":"dairy","aliases":{"en":["soy milk"]}},
  {"pl":"Mleko bez laktozy","en":"Lactose-free milk","category":"dairy"},
  {"pl":"Mleko pełne","en":"Whole milk","category":"dairy"},
  {"pl":"Mleko odtłuszczone","en":"Skimmed milk","category":"dairy"},
  {"pl":"Jogurt naturalny","en":"Plain yoghurt","category":"dairy","aliases":{"en":["plain yogurt","natural yogurt"]}},
  {"pl":"Jogurt grecki","en":"Greek yoghurt","category":"dairy"},
  {"pl":"Kefir","en":"Kefir","category":"dairy"},
  {"pl":"Maślanka","en":"Buttermilk","category":"dairy"},
  {"pl":"Masło","en":"Butter","category":"dairy"},
  {"pl":"Masło solone","en":"Salted butter","category":"dairy"},
  {"pl":"Śmietana","en":"Soured cream","category":"dairy"},
  {"pl":"Śmietanka kremówka","en":"Double cream","category":"dairy"},
  {"pl":"Twaróg","en":"Quark","category":"dairy"},
  {"pl":"Serek wiejski","en":"Cottage cheese","category":"dairy"},
  {"pl":"Margaryna","en":"Margarine","category":"dairy"},
  {"pl":"Ser żółty","en":"Semi-hard cheese","category":"dairy"},
  {"pl":"Ser pleśniowy","en":"Blue cheese","category":"dairy"},
  {"pl":"Ser kozi","en":"Goat cheese","category":"dairy"},
  {"pl":"Mozzarella","en":"Mozzarella","category":"dairy"},
  {"pl":"Parmezan","en":"Parmesan","category":"dairy"},
  {"pl":"Żółtka","en":"Egg yolks","category":"dairy"},
  {"pl":"Kapusta kiszona","en":"Sauerkraut","category":"vegetables","aliases":{"pl":["kapusta kieszona","kapusta kisona"]}},
  {"pl":"Kapusta włoska","en":"Savoy cabbage","category":"vegetables"},
  {"pl":"Ogórki kiszone","en":"Pickled cucumbers","category":"vegetables"},
  {"pl":"Ogórek","en":"Cucumber","category":"vegetables"},
  {"pl":"Papryka","en":"Bell pepper","category":"vegetables"},
  {"pl":"Marchew","en":"Carrots","category":"vegetables"},
  {"pl":"Ziemniaki","en":"Potatoes","category":"vegetables"},
  {"pl":"Bataty","en":"Sweet potatoes","category":"vegetables"},
  {"pl":"Pomidor","en":"Tomato","category":"vegetables"},
  {"pl":"Pomidor malinowy","en":"Pink tomato","category":"vegetables"},
  {"pl":"Cebula","en":"Onion","category":"vegetables"},
  {"pl":"Czosnek","en":"Garlic","category":"vegetables"},
  {"pl":"Seler naciowy","en":"Celery","category":"vegetables"},
  {"pl":"Szpinak","en":"Spinach","category":"vegetables"},
  {"pl":"Brokuł","en":"Broccoli","category":"vegetables"},
  {"pl":"Kalafior","en":"Cauliflower","category":"vegetables"},
  {"pl":"Por","en":"Leek","category":"vegetables"},
  {"pl":"Brukselka","en":"Brussels sprouts","category":"vegetables"},
  {"pl":"Szparagi","en":"Asparagus","category":"vegetables"},
  {"pl":"Rzodkiewki","en":"Radishes","category":"vegetables","aliases":{"pl":["rzedkiewki"]}},
  {"pl":"Pieczarki","en":"Mushrooms","category":"vegetables"},
  {"pl":"Cukinia","en":"Courgette","category":"vegetables","aliases":{"en":["zucchini"]}},
  {"pl":"Bakłażan","en":"Aubergine","category":"vegetables","aliases":{"en":["eggplant"]}},
  {"pl":"Buraki","en":"Beetroot","category":"vegetables"},
  {"pl":"Dynia","en":"Pumpkin","category":"vegetables"},
  {"pl":"Ogórki małosolne","en":"Lightly pickled cucumbers","category":"vegetables"},
  {"pl":"Jabłka","en":"Apples","category":"vegetables"},
  {"pl":"Gruszki","en":"Pears","category":"vegetables"},
  {"pl":"Banany","en":"Bananas","category":"vegetables"},
  {"pl":"Truskawki","en":"Strawberries","category":"vegetables"},
  {"pl":"Maliny","en":"Raspberries","category":"vegetables"},
  {"pl":"Borówki","en":"Blueberries","category":"vegetables"},
  {"pl":"Śliwki","en":"Plums","category":"vegetables"},
  {"pl":"Brzoskwinie","en":"Peaches","category":"vegetables"},
  {"pl":"Pomarańcze","en":"Oranges","category":"vegetables"},
  {"pl":"Cytryny","en":"Lemons","category":"vegetables"},
  {"pl":"Winogrona","en":"Grapes","category":"vegetables"},
  {"pl":"Ananas","en":"Pineapple","category":"vegetables"},
  {"pl":"Arbuz","en":"Watermelon","category":"vegetables"},
  {"pl":"Grejpfrut","en":"Grapefruit","category":"vegetables"},
  {"pl":"Rabarbar","en":"Rhubarb","category":"vegetables"},
  {"pl":"Awokado","en":"Avocado","category":"vegetables"},
  {"pl":"Koperek","en":"Dill","category":"vegetables"},
  {"pl":"Pietruszka","en":"Parsley","category":"vegetables"},
  {"pl":"Seler","en":"Celeriac","category":"vegetables"},
  {"pl":"Chleb","en":"Bread","category":"bakery"},
  {"pl":"Chleb żytni","en":"Rye bread","category":"bakery"},
  {"pl":"Chleb na zakwasie","en":"Sourdough bread","category":"bakery"},
  {"pl":"Chleb tostowy","en":"Sliced bread","category":"bakery"},
  {"pl":"Chleb pełnoziarnisty","en":"Wholemeal bread","category":"bakery"},
  {"pl":"Bułki","en":"Bread rolls","category":"bakery"},
  {"pl":"Kajzerka","en":"Kaiser roll","category":"bakery"},
  {"pl":"Bagietka","en":"Baguette","category":"bakery"},
  {"pl":"Bagietka czosnkowa","en":"Garlic baguette","category":"bakery"},
  {"pl":"Bułka do burgera","en":"Burger bun","category":"bakery"},
  {"pl":"Bajgiel","en":"Bagel","category":"bakery"},
  {"pl":"Chałka","en":"Challah bread","category":"bakery"},
  {"pl":"Rogal maślany","en":"Butter croissant","category":"bakery"},
  {"pl":"Drożdżówka","en":"Sweet yeast bun","category":"bakery"},
  {"pl":"Pita","en":"Pitta bread","category":"bakery"},
  {"pl":"Naan","en":"Naan bread","category":"bakery"},
  {"pl":"Tortilla pszenna","en":"Flour tortillas","category":"bakery"},
  {"pl":"Pieczywo chrupkie","en":"Crispbread","category":"bakery"},
  {"pl":"Paluchy chlebowe","en":"Breadsticks","category":"bakery"},
  {"pl":"Coca-Cola","en":"Coca-Cola","category":"drinks","aliases":{"pl":["cola"],"en":["cola","coke"]}},
  {"pl":"Coca-Cola w puszce","en":"Coca-Cola can","category":"drinks","aliases":{"pl":["puszka coli","puszkę coli","cola w puszce","puszka coca cola","cola puszka"],"en":["can of coke","coke can"]}},
  {"pl":"Coca-Cola w butelce","en":"Coca-Cola bottle","category":"drinks","aliases":{"pl":["butelka coli","cola w butelce","butelka coca cola"],"en":["bottle of coke","coke bottle"]}},
  {"pl":"Coca-Cola Zero","en":"Coca-Cola Zero","category":"drinks","aliases":{"pl":["cola zero"],"en":["cola zero","coke zero"]}},
  {"pl":"Fanta","en":"Fanta","category":"drinks"},
  {"pl":"Sprite","en":"Sprite","category":"drinks"},
  {"pl":"Pepsi","en":"Pepsi","category":"drinks"},
  {"pl":"Pepsi Max","en":"Pepsi Max","category":"drinks"},
  {"pl":"Woda gazowana","en":"Sparkling water","category":"drinks"},
  {"pl":"Woda niegazowana","en":"Still water","category":"drinks"},
  {"pl":"Woda kokosowa","en":"Coconut water","category":"drinks"},
  {"pl":"Sok pomarańczowy","en":"Orange juice","category":"drinks","aliases":{"pl":["sok z pomaranczy"]}},
  {"pl":"Sok jabłkowy","en":"Apple juice","category":"drinks"},
  {"pl":"Sok pomidorowy","en":"Tomato juice","category":"drinks"},
  {"pl":"Sok żurawinowy","en":"Cranberry juice","category":"drinks"},
  {"pl":"Napój energetyczny","en":"Energy drink","category":"drinks"},
  {"pl":"Lemoniada","en":"Lemonade","category":"drinks"},
  {"pl":"Herbata","en":"Tea","category":"drinks"},
  {"pl":"Herbata zielona","en":"Green tea","category":"drinks"},
  {"pl":"Herbata miętowa","en":"Peppermint tea","category":"drinks"},
  {"pl":"Mrożona herbata","en":"Iced tea","category":"drinks"},
  {"pl":"Mrożona kawa","en":"Iced coffee","category":"drinks"},
  {"pl":"Kawa","en":"Coffee","category":"drinks"},
  {"pl":"Kawa bezkofeinowa","en":"Decaf coffee","category":"drinks"},
  {"pl":"Kawa rozpuszczalna","en":"Instant coffee","category":"drinks"},
  {"pl":"Oranżada","en":"Orange soda","category":"drinks"},
  {"pl":"Tonik","en":"Tonic water","category":"drinks"},
  {"pl":"Piwo bezalkoholowe","en":"Alcohol-free beer","category":"drinks"},
  {"pl":"Wino czerwone","en":"Red wine","category":"drinks"},
  {"pl":"Prosecco","en":"Prosecco","category":"drinks"},
  {"pl":"Vegeta","en":"Vegeta","category":"seasonings","aliases":{"pl":["wegeta"]}},
  {"pl":"Papryka mielona","en":"Ground paprika","category":"seasonings"},
  {"pl":"Papryka wędzona","en":"Smoked paprika","category":"seasonings"},
  {"pl":"Pieprz czarny","en":"Black pepper","category":"seasonings"},
  {"pl":"Pieprz biały","en":"White pepper","category":"seasonings"},
  {"pl":"Sól","en":"Salt","category":"seasonings"},
  {"pl":"Sól morska","en":"Sea salt","category":"seasonings"},
  {"pl":"Kurkuma","en":"Turmeric","category":"seasonings"},
  {"pl":"Cynamon","en":"Cinnamon","category":"seasonings"},
  {"pl":"Oregano","en":"Oregano","category":"seasonings"},
  {"pl":"Bazylia","en":"Basil","category":"seasonings"},
  {"pl":"Tymianek","en":"Thyme","category":"seasonings"},
  {"pl":"Rozmaryn","en":"Rosemary","category":"seasonings"},
  {"pl":"Ziele angielskie","en":"Allspice","category":"seasonings"},
  {"pl":"Gałka muszkatołowa","en":"Nutmeg","category":"seasonings"},
  {"pl":"Liść laurowy","en":"Bay leaves","category":"seasonings"},
  {"pl":"Czosnek granulowany","en":"Garlic powder","category":"seasonings"},
  {"pl":"Sos sojowy","en":"Soy sauce","category":"seasonings"},
  {"pl":"Sos pomidorowy","en":"Tomato sauce","category":"seasonings"},
  {"pl":"Musztarda","en":"Mustard","category":"seasonings"},
  {"pl":"Majonez","en":"Mayonnaise","category":"seasonings"},
  {"pl":"Ketchup","en":"Ketchup","category":"seasonings"},
  {"pl":"Ocet jabłkowy","en":"Cider vinegar","category":"seasonings"},
  {"pl":"Ocet balsamiczny","en":"Balsamic vinegar","category":"seasonings"},
  {"pl":"Pasta curry","en":"Curry paste","category":"seasonings"},
  {"pl":"Kolendra mielona","en":"Ground coriander","category":"seasonings"},
  {"pl":"Chrzan","en":"Horseradish","category":"seasonings"},
  {"pl":"Kmin rzymski","en":"Cumin","category":"seasonings"},
  {"pl":"Ryż","en":"Rice","category":"pantry"},
  {"pl":"Ryż basmati","en":"Basmati rice","category":"pantry"},
  {"pl":"Ryż brązowy","en":"Brown rice","category":"pantry"},
  {"pl":"Makaron","en":"Pasta","category":"pantry"},
  {"pl":"Mąka","en":"Flour","category":"pantry"},
  {"pl":"Mąka żytnia","en":"Rye flour","category":"pantry"},
  {"pl":"Mąka pszenna","en":"Wheat flour","category":"pantry"},
  {"pl":"Skrobia kukurydziana","en":"Cornflour","category":"pantry"},
  {"pl":"Płatki owsiane","en":"Oats","category":"pantry"},
  {"pl":"Kasza jaglana","en":"Millet","category":"pantry"},
  {"pl":"Kasza gryczana","en":"Buckwheat","category":"pantry"},
  {"pl":"Kasza jęczmienna","en":"Pearl barley","category":"pantry"},
  {"pl":"Kuskus","en":"Couscous","category":"pantry"},
  {"pl":"Soczewica czerwona","en":"Red lentils","category":"pantry"},
  {"pl":"Ciecierzyca","en":"Chickpeas","category":"pantry"},
  {"pl":"Fasola biała","en":"White beans","category":"pantry"},
  {"pl":"Fasola w puszce","en":"Canned beans","category":"pantry"},
  {"pl":"Pomidory w puszce","en":"Tinned tomatoes","category":"pantry"},
  {"pl":"Tuńczyk w puszce","en":"Canned tuna","category":"pantry"},
  {"pl":"Cukier","en":"Sugar","category":"pantry","aliases":{"pl":["cukru"]}},
  {"pl":"Cukier puder","en":"Icing sugar","category":"pantry"},
  {"pl":"Olej słonecznikowy","en":"Sunflower oil","category":"pantry"},
  {"pl":"Oliwa z oliwek","en":"Olive oil","category":"pantry"},
  {"pl":"Masło orzechowe","en":"Peanut butter","category":"pantry"},
  {"pl":"Proszek do pieczenia","en":"Baking powder","category":"pantry"},
  {"pl":"Soda oczyszczona","en":"Bicarbonate of soda","category":"pantry"},
  {"pl":"Kukurydza w puszce","en":"Tinned sweetcorn","category":"pantry"},
  {"pl":"Drożdże instant","en":"Instant yeast","category":"pantry"},
  {"pl":"Czekolada","en":"Chocolate","category":"snacks"},
  {"pl":"Czekolada gorzka","en":"Dark chocolate","category":"snacks"},
  {"pl":"Czekolada mleczna","en":"Milk chocolate","category":"snacks"},
  {"pl":"Chipsy","en":"Crisps","category":"snacks","aliases":{"en":["potato chips"]}},
  {"pl":"Chipsy solone","en":"Ready salted crisps","category":"snacks"},
  {"pl":"Krakersy","en":"Crackers","category":"snacks"},
  {"pl":"Paluszki solone","en":"Salted pretzel sticks","category":"snacks"},
  {"pl":"Ciastka","en":"Cookies","category":"snacks"},
  {"pl":"Ciastka owsiane","en":"Oat cookies","category":"snacks"},
  {"pl":"Herbatniki","en":"Biscuits","category":"snacks"},
  {"pl":"Wafelki","en":"Wafers","category":"snacks"},
  {"pl":"Żelki","en":"Gummies","category":"snacks"},
  {"pl":"Cukierki miętowe","en":"Mint sweets","category":"snacks"},
  {"pl":"Guma do żucia","en":"Chewing gum","category":"snacks"},
  {"pl":"Popcorn","en":"Popcorn","category":"snacks"},
  {"pl":"Orzeszki solone","en":"Salted peanuts","category":"snacks"},
  {"pl":"Migdały prażone","en":"Roasted almonds","category":"snacks"},
  {"pl":"Pistacje","en":"Pistachios","category":"snacks"},
  {"pl":"Pianki","en":"Marshmallows","category":"snacks"},
  {"pl":"Chałwa","en":"Halva","category":"snacks"},
  {"pl":"Baton proteinowy","en":"Protein bar","category":"snacks"},
  {"pl":"Mrożony groszek","en":"Frozen peas","category":"frozen"},
  {"pl":"Mrożona fasolka","en":"Frozen green beans","category":"frozen"},
  {"pl":"Mrożone maliny","en":"Frozen raspberries","category":"frozen"},
  {"pl":"Mrożone borówki","en":"Frozen blueberries","category":"frozen"},
  {"pl":"Mrożone mango","en":"Frozen mango","category":"frozen"},
  {"pl":"Mrożony szpinak","en":"Frozen spinach","category":"frozen"},
  {"pl":"Mrożony brokuł","en":"Frozen broccoli","category":"frozen"},
  {"pl":"Mrożony kalafior","en":"Frozen cauliflower","category":"frozen"},
  {"pl":"Mrożone frytki","en":"Frozen chips","category":"frozen"},
  {"pl":"Mrożona pizza","en":"Frozen pizza","category":"frozen"},
  {"pl":"Mrożone paluszki rybne","en":"Frozen fish fingers","category":"frozen"},
  {"pl":"Mrożone krewetki","en":"Frozen prawns","category":"frozen"},
  {"pl":"Mrożone pierogi","en":"Frozen pierogi","category":"frozen"},
  {"pl":"Lody waniliowe","en":"Vanilla ice cream","category":"frozen"},
  {"pl":"Lody czekoladowe","en":"Chocolate ice cream","category":"frozen"},
  {"pl":"Lody truskawkowe","en":"Strawberry ice cream","category":"frozen"},
  {"pl":"Sorbet cytrynowy","en":"Lemon sorbet","category":"frozen"},
  {"pl":"Papier toaletowy","en":"Toilet roll","category":"household","aliases":{"en":["toilet paper"]}},
  {"pl":"Ręczniki papierowe","en":"Kitchen roll","category":"household"},
  {"pl":"Płyn do naczyń","en":"Washing-up liquid","category":"household","aliases":{"en":["dishwashing liquid","dish soap"]}},
  {"pl":"Proszek do prania","en":"Washing powder","category":"household"},
  {"pl":"Kapsułki do prania","en":"Laundry pods","category":"household"},
  {"pl":"Płyn do płukania tkanin","en":"Fabric conditioner","category":"household"},
  {"pl":"Tabletki do zmywarki","en":"Dishwasher tablets","category":"household"},
  {"pl":"Worki na śmieci","en":"Bin liners","category":"household"},
  {"pl":"Płyn do szyb","en":"Glass cleaner","category":"household"},
  {"pl":"Płyn do podłóg","en":"Floor cleaner","category":"household"},
  {"pl":"Środek do toalety","en":"Toilet cleaner","category":"household"},
  {"pl":"Wybielacz","en":"Bleach","category":"household"},
  {"pl":"Odkamieniacz","en":"Descaler","category":"household"},
  {"pl":"Folia spożywcza","en":"Cling film","category":"household"},
  {"pl":"Folia aluminiowa","en":"Aluminium foil","category":"household"},
  {"pl":"Papier do pieczenia","en":"Baking paper","category":"household"},
  {"pl":"Worki do zamrażarki","en":"Freezer bags","category":"household"},
  {"pl":"Gąbki do naczyń","en":"Dish sponges","category":"household"},
  {"pl":"Rękawice gumowe","en":"Rubber gloves","category":"household"},
  {"pl":"Ściereczki z mikrofibry","en":"Microfibre cloths","category":"household"},
  {"pl":"Odświeżacz powietrza","en":"Air freshener","category":"household"},
  {"pl":"Pasta do zębów","en":"Toothpaste","category":"personal"},
  {"pl":"Szczoteczka do zębów","en":"Toothbrush","category":"personal"},
  {"pl":"Nić dentystyczna","en":"Dental floss","category":"personal"},
  {"pl":"Płyn do płukania ust","en":"Mouthwash","category":"personal"},
  {"pl":"Szampon","en":"Shampoo","category":"personal"},
  {"pl":"Suchy szampon","en":"Dry shampoo","category":"personal"},
  {"pl":"Odżywka do włosów","en":"Hair conditioner","category":"personal"},
  {"pl":"Żel pod prysznic","en":"Shower gel","category":"personal"},
  {"pl":"Mydło","en":"Soap","category":"personal"},
  {"pl":"Dezodorant","en":"Deodorant","category":"personal"},
  {"pl":"Antyperspirant","en":"Antiperspirant","category":"personal"},
  {"pl":"Tampony","en":"Tampons","category":"personal"},
  {"pl":"Podpaski","en":"Sanitary pads","category":"personal"},
  {"pl":"Wkładki higieniczne","en":"Panty liners","category":"personal"},
  {"pl":"Krem do rąk","en":"Hand cream","category":"personal"},
  {"pl":"Krem przeciwsłoneczny","en":"Sun cream","category":"personal"},
  {"pl":"Pianka do golenia","en":"Shaving foam","category":"personal"},
  {"pl":"Maszynka do golenia","en":"Razor","category":"personal"},
  {"pl":"Balsam do ciała","en":"Body lotion","category":"personal"},
  {"pl":"Płyn micelarny","en":"Micellar water","category":"personal"},
  {"pl":"Waciki","en":"Cotton pads","category":"personal"},
  {"pl":"Patyczki higieniczne","en":"Cotton buds","category":"personal"},
  {"pl":"Pomadka ochronna","en":"Lip balm","category":"personal"},
  {"pl":"Lakier do paznokci","en":"Nail polish","category":"personal"},
  {"pl":"Mielona wołowina","en":"Minced beef","category":"meat","aliases":{"en":["ground beef","beef mince"]}},
  {"pl":"Cheddar","en":"Cheddar cheese","category":"dairy"},
  {"pl":"Chleb na zakwasie","en":"Sourdough bread","category":"bakery","aliases":{"en":["sourdough loaf"]}}
];
const SHOPPING_PRODUCTS_BY_NAME=new Map(SHOPPING_SUGGESTIONS.flatMap(entry=>['pl','en'].flatMap(locale=>[entry[locale],...(entry.aliases?.[locale] || [])].map(name=>[words(name).join(' '),entry]))));

function shoppingMergeOptions(name) {
  const known=SHOPPING_PRODUCTS_BY_NAME.get(words(name).join(' '));
  const match_names=known?[known.pl,known.en,...array(known.aliases?.pl),...array(known.aliases?.en)]:[];
  return {merge:true,match_names};
}
const SHOPPING_PACK_PRESETS=[
  {products:new Set(['Milk','Oat milk','Almond milk','Soya milk','Lactose-free milk','Whole milk','Skimmed milk']),sizes:['0.5 l','1 l','1.5 l','2 l'],preferred:'1 l'},
  {products:new Set(['Coca-Cola','Coca-Cola Zero','Fanta','Sprite','Pepsi','Pepsi Max']),sizes:['330 ml','500 ml','1 l','1.5 l','2 l'],preferred:'1 l'},
  {products:new Set(['Coca-Cola can']),sizes:['330 ml','8 × 330 ml'],preferred:'330 ml'},
  {products:new Set(['Coca-Cola bottle']),sizes:['500 ml','1 l','1.5 l','2 l'],preferred:'500 ml'},
  {products:new Set(['Chicken','Chicken breast','Chicken thighs','Chicken wings']),sizes:['500 g','1 kg','1.5 kg','2 kg'],preferred:'500 g'},
  {products:new Set(['Eggs']),sizes:['6 pcs','10 pcs','12 pcs','15 pcs'],preferred:'6 pcs'},
];

function shoppingPackLabel(value, language) {
  const pieces=/^(\d+)\s*(?:szt\.?|pcs?)$/i.exec(value.trim());
  if(pieces) return pieces[1]+' '+(language==='pl'?'szt.':'pcs');
  const size=/^(\d+(?:[.,]\d+)?)\s*(ml|l|g|kg)(?:\s*[e℮])?$/i.exec(value.trim());
  if(!size) return value;
  const unit=size[2].toLowerCase();
  const amount=language==='pl'?size[1].replace('.',','):size[1].replace(',','.');
  return amount+' '+(unit==='l'&&language==='en'?'L':unit);
}

const SHOPMATE_RETAIL_PACKS = [
  {store:'tesco',name:'Coca-Cola Original Taste 500 ml bottle',aliases:['Coca-Cola','Cola','Coca-Cola w butelce','Coca-Cola bottle','butelka coli','bottle of coke'],size:'500 ml',
    page:'https://www.tesco.com/shop/en-GB/products/258458190',
    image:'https://digitalcontent.api.tesco.com/v2/media/ghs/07eb5ebe-944b-4ee2-9011-76483935837e/352097f7-f30e-4f97-b1aa-eac348a89dc8_26047580.jpeg?h=960&w=960'},
  {store:'tesco',name:'Coca-Cola Original Taste 330 ml can',aliases:['Coca-Cola','Cola','Coca-Cola w puszce','Coca-Cola can','puszka coli','can of coke'],size:'330 ml',
    page:'https://www.tesco.com/shop/en-GB/products/254855716',
    image:'https://digitalcontent.api.tesco.com/v2/media/ghs/02f86646-764d-404e-9941-786fc6f87e1a/54cbadde-5e8d-44f2-804b-8a5c423f64df_2034414780.jpeg?h=960&w=960'},
  {store:'tesco',name:'Coca-Cola Original Taste Soft Drink Cans',aliases:['Coca-Cola','Cola','Coca-Cola w puszce','Coca-Cola can','puszka coli','can of coke'],size:'8 × 330 ml',
    page:'https://www.tesco.com/shop/en-GB/products/266798828',
    image:'https://digitalcontent.api.tesco.com/v2/media/ghs/82e30968-753b-421d-9aa0-d2571af99f56/e5bc01bc-ec78-4b31-8ec7-ef7412d9fb5e_4144539947.jpeg?h=960&w=960'},
  {store:'tesco',name:'Tesco Short Spaghetti',aliases:['Short spaghetti','Makaron spaghetti krótki'],size:'500 g',
    page:'https://www.tesco.com/shop/en-GB/products/254878401',
    image:'https://digitalcontent.api.tesco.com/v2/media/ghs/dd24290f-3a54-45e6-b88f-399ecc5cb9a5/3b6b6eec-ce96-4e0a-95c4-d3fc61694c88_1157947769.jpeg?h=960&w=960'},
  {store:'tesco',name:'Tesco Plain Flour',aliases:['Plain flour','Mąka pszenna'],size:'1.5 kg',
    page:'https://www.tesco.com/shop/en-GB/products/254917828',
    image:'https://digitalcontent.api.tesco.com/v2/media/ghs/6c5f9015-8a5b-420d-bc52-8d26ec3572c8/a6002ed9-4870-4e76-a265-ad27bd93fa2d_1429912306.jpeg?h=960&w=960'},
  {store:'tesco',name:'Tesco Golden Breadcrumbs',aliases:['Golden breadcrumbs','Bułka tarta złocista'],size:'175 g',
    page:'https://www.tesco.com/shop/en-GB/products/278834077',
    image:'https://digitalcontent.api.tesco.com/v2/media/ghs/00cc6959-4818-4f2c-895a-9e78482954db/4ccb4a44-cb6a-49e3-baf7-5908fac3e423_1574155600.jpeg?h=960&w=960'},
  {store:'tesco',name:'Tesco Fusilli Pasta Twists',aliases:['Fusilli','Makaron świderki'],size:'1 kg',
    page:'https://www.tesco.com/shop/en-GB/products/254878499',
    image:'https://digitalcontent.api.tesco.com/v2/media/ghs/b262b57c-7e98-4ffd-b5ee-60128d4cee67/31efb9cc-ceaf-470d-bccd-9679db17f6fb_208665396.jpeg?h=960&w=960'},
  {store:'tesco',name:'Tesco Basmati Rice',aliases:['Basmati rice','Ryż basmati'],size:'1 kg',
    page:'https://www.tesco.com/shop/en-GB/products/254877477',
    image:'https://digitalcontent.api.tesco.com/v2/media/ghs/9d3e4b47-b34e-4842-8b93-9e29aee874d9/9337f789-72d4-46c9-832e-c65697d84817_2020474177.jpeg?h=960&w=960'},
  {store:'lidl',name:'Belbake Plain Flour',aliases:['Plain flour','Mąka pszenna'],size:'1.5 kg',
    page:'https://www.lidl.co.uk/p/belbake-plain-flour-1-5kg/p10019688',
    image:'https://imgproxy-retcat.assets.schwarz/QcJKoqzc_nCtyZFCrPA_qZvEZbPjZudwhCFVsr6Cguw/sm:0/exar:1:ce/w:1278/h:959/cz/M6Ly9wcm9kLWNhd/GFsb2ctbWVkaWEvdWsvMS9CRDRDNzBDMjU3QTlFRjZFMjY5OTU3MzQ/0MDk3RjUwMDhFNzk2MDJGOUQwNkMzQTk5NjgzRTk4MzM2REMyRkVGLmpwZw.jpg'},
  {store:'lidl',name:'Belbake Cornflour',aliases:['Cornflour','Skrobia kukurydziana'],size:'400 g',
    page:'https://www.lidl.co.uk/p/belbake-cornflour/p10006537',
    image:'https://imgproxy-retcat.assets.schwarz/wfffUV7hdcoZb2WZOXxno8UYK5L9dw-FsBqCLHhQiXQ/sm:0/exar:1:ce/w:1278/h:959/cz/M6Ly9wcm9kLWNhd/GFsb2ctbWVkaWEvdWsvMS8zNTUwMTcyQzNFRjZFMDkyNDI0QjE4NDg/xODlEOUFDNzFDRDZDRDFCNDEyQUVBMjMyNDM1MzYyODJGQkMwN0FFLmpwZw.jpg'},
  {store:'lidl',name:'Belbake Demerara Sugar',aliases:['Demerara sugar','Cukier demerara'],size:'1 kg',
    page:'https://www.lidl.co.uk/p/belbake-demarara-sugar/p10001080',
    image:'https://imgproxy-retcat.assets.schwarz/Ih_xD_9g7_jF-wkKU02KiO9upUaF9yILdHfHkvz3Ov4/sm:0/exar:1:ce/w:1278/h:959/cz/M6Ly9wcm9kLWNhd/GFsb2ctbWVkaWEvdWsvMS8zOTkxMEY0NkUxNzA2OTQ4QjYzOEVEQTg/2NURDQjI3MTA2NzlDRDdFN0IzRUI4RDc4MjI2MzNDRjRENTU2NzZFLmpwZw.jpg'},
  {store:'lidl',name:'Belbake Light Brown Soft Sugar',aliases:['Light brown soft sugar','Jasny brązowy cukier'],size:'1 kg',
    page:'https://www.lidl.co.uk/p/belbake-fairtrade-light-brown-soft-sugar/p10006539',
    image:'https://imgproxy-retcat.assets.schwarz/nc7n4G2auPE45KcJ71BjbNbWjGvHt_J51q4ZG16X6q4/sm:0/exar:1:ce/w:1278/h:959/cz/M6Ly9wcm9kLWNhd/GFsb2ctbWVkaWEvdWsvMS8wRjcyRDAyQjAxQjU3RkY4MEVEOERBMzR/GMURENkVDMDQzODQ0QUMwMTQxQjdENEU5MDgwRjQ0RUQ0RDQzMkFCLmpwZw.jpg'},
];

function shopmateRetailPack(name, size, store) {
  if(!size || !store) return;
  const key=words(name).join(' ');
  const known=SHOPPING_PRODUCTS_BY_NAME.get(key);
  const pack=shoppingPackLabel(size,'en').toLowerCase().replace(/\s+/g,'').replace('×','x');
  const matches=SHOPMATE_RETAIL_PACKS.filter(entry=>entry.store===store&&
    shoppingPackLabel(entry.size,'en').toLowerCase().replace(/\s+/g,'').replace('×','x')===pack&&
    [entry.name,...entry.aliases].some(alias=>{
      const aliasKey=words(alias).join(' ');
      return aliasKey===key||Boolean(known&&SHOPPING_PRODUCTS_BY_NAME.get(aliasKey)===known);
    }));
  if(matches.length===1) return matches[0];
}

function shoppingPackChoices(name, product, language) {
  const packOptions=array(product?.options || product?.pack_options).filter(option=>option?.name?.trim());
  if(packOptions.length) {
    const configured=product.default_pack&&packOptions.find(option=>product.default_pack===option.id||product.default_pack===option.name);
    const options=[...new Set(packOptions.map(option=>option.name))];
    return {options:options.map(id=>({id,name:shoppingPackLabel(id,language)})),preferred:configured?.name || ''};
  }
  const key=words(name).join(' ');
  const canonical=SHOPPING_PRODUCTS_BY_NAME.get(key)?.en;
  const preset=SHOPPING_PACK_PRESETS.find(entry=>entry.products.has(canonical));
  const sizes=preset?.sizes || [...new Set(SHOPMATE_RETAIL_PACKS.filter(entry=>
    [entry.name,...entry.aliases].some(alias=>words(alias).join(' ')===key)).map(entry=>entry.size))];
  return {options:sizes.map(id=>({id,name:shoppingPackLabel(id,language)})),preferred:preset?.preferred || ''};
}

function classifyShoppingProduct(value,catalogue='',saved='') {
 const tokens=words(value);
 const phrase=tokens.join(' ');
 const specific=SHOPPING_PRODUCTS_BY_NAME.get(phrase)?.category || SHOPPING_CATEGORY_PHRASES.find(([,pattern])=>pattern.test(phrase))?.[0];
 if(specific) return specific;
 if(catalogue) return catalogue;
 for(const token of tokens) {
   const category=SHOPPING_CATEGORY_WORDS.find(([,pattern])=>pattern.test(token))?.[0];
   if(category) return category;
 }
 return saved;
}

function shoppingMatchScore(query,value){const label=words(value).join(' ');if(label===query)return 0;if(label.startsWith(query))return 1;if(label.includes(' '+query))return 2;return Infinity;}

function strictShoppingSuggestions(value,language,products){
  const query=words(value).join(' ');
  if(query.length<2) return [];
  const matches=[];
  const add=(name,aliases,category,product)=>{
    if(!name) return;
    const score=Math.min(shoppingMatchScore(query,name),...aliases.map(alias=>shoppingMatchScore(query,alias)+0.25));
    if(Number.isFinite(score)) matches.push({name,category,product,score});
  };
  for(const entry of SHOPPING_SUGGESTIONS) {
    add(entry[language],[entry.pl,entry.en,...(entry.aliases?.pl || []),...(entry.aliases?.en || [])],entry.category);
  }
  for(const product of products) {
    const name=product.names?.[language];
    if(!name || [name,product.name,...Object.values(product.names || {})].some(label=>SHOPPING_PRODUCTS_BY_NAME.has(words(label).join(' ')))) continue;
    const aliases=[product.name,product.original_name,...Object.values(product.names || {}),...(Array.isArray(product.aliases)?product.aliases:[])];
    add(name,aliases,undefined,product);
  }
  matches.sort((a,b)=>a.score-b.score);
  const seen=new Set();
  return matches.filter(({name})=>{
    const key=words(name).join(' ');
    if(seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0,4);
}

function shoppingProductDisplayName(name,language,product,packaged){
  const known=SHOPPING_PRODUCTS_BY_NAME.get(words(name).join(' '));
  return known?.[language] || packaged?.names?.[language] || product?.names?.[language] || name;
}

function mainListClearSnapshot(items) {
  return items.map(({uid,summary,status})=>({uid,summary,status}));
}

function matchMainListClearSnapshot(confirmed,items) {
  if(!Array.isArray(items)||!confirmed.length||items.length!==confirmed.length) return null;
  const current=new Map(items.map(item=>[item.uid,item]));
  const ids=new Set();
  for(const expected of confirmed) {
    const item=current.get(expected.uid);
    if(!expected.uid||ids.has(expected.uid)||!item||item.summary!==expected.summary||item.status!==expected.status) return null;
    ids.add(expected.uid);
  }
  return [...ids];
}

const SM_TAB_LABELS={shopping:['Zakupy','Shopping'],wallet:['Karty','Cards'],inventory:['Spiżarnia','Pantry'],products:['Katalog','Catalogue'],recipes:['Przepisy','Recipes'],smart:['Historia','History'],stores:['Sklepy','Stores'],home:['Start','Home']};
const SM_OPTIONAL_TABS=Object.keys(SM_TAB_LABELS).filter(page=>page!=='shopping');
const SM_DEFAULT_TABS=['wallet','inventory'];
const SM_FOLD_STYLES={standard:['Pełna karta','Full card'],rows:['Lista z podświetleniem','Highlighted list'],tiles:['Kafelki produktów','Product tiles'],mini:['Minimalny podgląd','Minimal preview']};
const SM_MINI_ICONS={basket:['Koszyk','Basket','mdi:basket-outline'],cart:['Wózek','Cart','mdi:cart-outline'],bag:['Torba','Bag','mdi:shopping-outline']};
const SM_MINI_COLORS={
  blue:['Niebieski','Blue','light-dark(#1976d2,#64b5f6)'],
  green:['Zielony','Green','light-dark(#2e7d32,#81c784)'],
  orange:['Pomarańczowy','Orange','light-dark(#a84600,#ffb466)'],
  purple:['Fioletowy','Purple','light-dark(#7b1fa2,#ce93d8)'],
};
const SM_MINI_MOTIONS={none:['Brak','Off'],pulse:['Puls','Pulse'],bounce:['Podskok','Bounce'],sway:['Kołysanie','Sway']};
const SM_MINI_FRAMES={
  pulse:[{transform:'none'},{transform:'scale(1.16)'},{transform:'none'}],
  bounce:[{transform:'none'},{transform:'translateY(-4px)'},{transform:'none'}],
  sway:[{transform:'none'},{transform:'rotate(-12deg)'},{transform:'rotate(12deg)'},{transform:'none'}],
};
const SM_MINI_IDLE_DELAY=20000;
function miniAppearance(options) {
  const glyph=Object.hasOwn(SM_MINI_ICONS,options.mini_icon)?SM_MINI_ICONS[options.mini_icon]:SM_MINI_ICONS.basket;
  const colour=Object.hasOwn(SM_MINI_COLORS,options.mini_color)?SM_MINI_COLORS[options.mini_color]:SM_MINI_COLORS.blue;
  return { glyph:glyph[2], colour:colour[2] };
}
const SM_FOLD_COLORS={category:['Kolory kategorii','Category colours'],green:['Zielony','Green'],blue:['Niebieski','Blue'],purple:['Fioletowy','Purple'],neutral:['Neutralny','Neutral']};
const SM_FOLD_MOTIONS={smooth:['Płynna','Smooth'],spring:['Sprężysta','Spring'],none:['Wyłączona','Off']};
const SM_EFFECTS={fade:['Płynne pojawianie','Fade'],slide:['Przesunięcie','Slide'],pulse:['Puls','Pulse'],none:['Wyłączone','Off']};
const SM_MOTION_ICONS={'':'mdi:account-circle-outline',fade:'mdi:transition',slide:'mdi:arrow-right',pulse:'mdi:pulse',smooth:'mdi:waves',spring:'mdi:chart-bell-curve',none:'mdi:pause-circle-outline'};
const SM_EFFECT_FRAMES={
  fade:[{opacity:.28},{opacity:1}],
  slide:[{transform:'translateX(-16px)'},{transform:'none'}],
  pulse:[{transform:'scale(1)'},{transform:'scale(.95)'},{transform:'scale(1)'}],
};
const foldMotionFrames=tiles=>[{opacity:.25,transform:tiles?'translateY(7px) scale(.96)':'translateX(-7px)'},{opacity:1,transform:'none'}];
const foldMotionTiming=(style,index=0)=>({
  duration:style==='spring'?300:215,delay:index*32,easing:style==='spring'?'cubic-bezier(.21,.81,.25,1.2)':'ease-out',fill:'backwards'
});
const SM_FOLD_INTERVALS=['4','6','10','15','20'];
const SM_FOLD_DEFAULTS={fold_style:'standard',fold_color:'category',fold_motion:'smooth',fold_products:'2',fold_interval:'6',mini_icon:'basket',mini_color:'blue',mini_motion:'pulse',mini_idle:false};
const SM_CARD_SIZES={small:{estimate:4,labels:['Mała','Small']},standard:{estimate:6,labels:['Standardowa','Standard']},large:{estimate:8,labels:['Duża','Large']}};
const SM_DISPLAY_OPTIONS={show_progress:['Pasek postępu','Progress bar'],show_quantity:['Przyciski ilości','Quantity controls'],show_remove:['Przycisk usuwania','Remove button'],show_photos:['Zdjęcia produktów','Product photos'],show_stores:['Wybór listy zakupów','Shopping list picker'],show_item_store:['Wybór sklepu przy dodawaniu produktu','Store picker when adding an item']};
const showShoppingItemStore=config=>(config?.show_item_store ?? config?.show_stores)!==false;
const SM_DEFAULT_ITEM_STORES=['Lidl','Tesco'];
const shoppingStoreName=value=>typeof value==='string'?value.trim().replace(/\s+/g,' ').slice(0,60).trim().replace(/(?<!\S)-(?!\S)/g,'–'):'';
function shoppingItemStores(config) {
  if(!Array.isArray(config?.item_stores)) return SM_DEFAULT_ITEM_STORES;
  const names=new Map();
  for(const value of config.item_stores) {
    const name=shoppingStoreName(value);
    if(name&&!names.has(normalize(name))) names.set(normalize(name),name);
  }
  return [...names.values()];
}
const SM_LAYOUT_DESCRIPTIONS={
  standard:['Pełna lista od razu na pulpicie.','The full list is visible on the dashboard.'],
  rows:['Krótki podgląd z produktami jeden pod drugim.','A compact preview with products stacked in rows.'],
  tiles:['Krótki podgląd z produktami obok siebie.','A compact preview with products side by side.'],
  mini:['Jeden wiersz z ikoną i skrótem listy.','One row with an icon and a shopping summary.'],
};
const SM_EDITOR_SECTIONS={
  layout:['Układ i rozmiar karty','Card layout and size'],
  shopping:['Lista zakupów','Shopping list'],
  tabs:['Zakładki karty','Card tabs'],
  appearance:['Wygląd i język','Appearance and language'],
};
const SM_EDITOR_STYLE=`<style>
  :host{display:block;color:var(--primary-text-color,#172820);font:inherit}
  .form,.field,.motion-picker{display:grid;gap:10px;min-inline-size:0}
  fieldset{margin:0;padding:10px 12px 13px;min-inline-size:0;border:1px solid var(--divider-color,#dce5dc);border-radius:12px}
  legend{padding:0 6px;font-weight:700}p{margin:0 0 8px;color:var(--secondary-text-color,#57665e);font-size:.9em}
  .grid,.layout-options{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,155px),1fr));gap:8px}
  .switch{display:flex;gap:7px;align-items:center;min-height:36px}.switch input{accent-color:var(--primary-color,#176444);width:17px;height:17px}
  .field{gap:4px}.section-options{margin-block:12px 0}.section-options .motion-picker{grid-column:1/-1}
  select,input[type=text],button{box-sizing:border-box;min-height:40px;padding:6px 8px;border:1px solid var(--divider-color,#dce5dc);border-radius:8px;color:inherit;background:var(--card-background-color,var(--primary-background-color,#fff));font:inherit}
  select,input[type=text]{width:100%}button{cursor:pointer}button:disabled{cursor:default;opacity:.55}
  button:focus-visible,select:focus-visible{outline:2px solid var(--primary-color,#176444);outline-offset:2px}
  .layout-option{display:grid;align-content:start;gap:6px;text-align:start;padding:8px;min-width:0}
  .layout-option[aria-pressed=true]{border-color:var(--primary-color,#176444);box-shadow:inset 0 0 0 1px var(--primary-color,#176444)}
  .layout-option small{color:var(--secondary-text-color,#57665e);line-height:1.3}
  .example{display:grid;align-content:start;gap:5px;min-block-size:100px;padding:7px;background:var(--secondary-background-color,#f6f7f2);border:1px solid var(--divider-color,#dce5dc);border-radius:8px;font-size:.78rem}
  .example-head{display:flex;justify-content:space-between;gap:5px;align-items:center;font-weight:700;line-height:1.2}
  .example-head ha-icon,.example-item ha-icon{--mdc-icon-size:14px;flex:none}
  .example-track{height:4px;background:var(--divider-color,#dce5dc);border-radius:10px;overflow:hidden}
  .example-track::before{content:'';display:block;width:36%;height:100%;background:var(--primary-color,#176444)}
  .example-items{display:grid;gap:4px}
  .example-item{display:flex;gap:4px;align-items:center;min-width:0;min-height:23px;padding:2px 5px;background:var(--card-background-color,#fff);border-radius:4px}
  .example-item span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .example-item small{margin-inline-start:auto}.example-item:first-child{--sample-colour:#3361a1}.example-item:last-child{--sample-colour:#166a45}
  .example[data-colour=blue]{--preview-colour:#2353aa}.example[data-colour=green]{--preview-colour:#216345}.example[data-colour=purple]{--preview-colour:#674298}.example[data-colour=neutral]{--preview-colour:var(--secondary-text-color,#57665e)}
  .example[data-layout=rows] .example-item,.example[data-layout=tiles] .example-item{background:color-mix(in srgb,var(--preview-colour,var(--sample-colour)) 16%,var(--card-background-color,#fff));border-inline-start:2px solid var(--preview-colour,var(--sample-colour))}
  .example[data-layout=tiles] .example-items{grid-template-columns:repeat(2,minmax(0,1fr))}
  .example[data-layout=tiles] .example-item{display:grid;grid-template-columns:auto 1fr;min-height:37px}
  .example[data-layout=tiles] .example-item span{grid-column:1/-1;grid-row:2}
  .example-note{font-size:.72rem;color:var(--secondary-text-color,#57665e)}
  .example[data-layout=mini]{min-block-size:0}
  .example[data-layout=mini] .example-head{justify-content:flex-start}
  .example[data-layout=mini] .example-head>ha-icon:first-child{color:var(--sm-mini-icon-color)}
  .example[data-layout=mini] .example-head>ha-icon:last-child{margin-inline-start:auto}
  .layout-guide{--guide-panel:#414863;--guide-stage:#2b334f;--guide-sample:#353f5d;--guide-stroke:#646d90;--guide-accent:#8ad5eb;--guide-muted:#d4d9ea;box-sizing:border-box;width:min(92vw,396px);max-height:90dvh;overflow:auto;padding:14px;border:1px solid var(--guide-stroke);border-radius:17px;color:#f6f7ff;background:var(--guide-panel);color-scheme:dark;box-shadow:0 12px 38px #0007}
  .layout-guide::backdrop{background:#11172aab}
  .layout-guide-launch{display:inline-flex;align-items:center;gap:6px;margin-block:8px}
  .layout-guide-label{display:flex;align-items:center;gap:6px;margin-bottom:8px;font-size:.72rem;font-weight:700;letter-spacing:.045em;text-transform:uppercase;color:var(--guide-accent)}
  .layout-guide-label ha-icon,.layout-guide-launch ha-icon{--mdc-icon-size:17px}
  .layout-guide-stage{position:relative;box-sizing:border-box;display:grid;place-content:center;grid-template-columns:minmax(0,250px);gap:6px;min-height:136px;margin-bottom:11px;padding:9px;border:1px solid var(--guide-stroke);border-radius:11px;background:var(--guide-stage)}
  .layout-guide[data-practice] .layout-guide-stage{grid-template-columns:minmax(0,1fr)}
  .layout-guide-touch{position:absolute;top:0;left:0;z-index:1;pointer-events:none;display:block;inline-size:22px;block-size:22px;border:2px solid var(--guide-accent);border-radius:50%;background:#85d8ef45;box-shadow:0 0 0 3px #a2e8ff30;opacity:0}
  .layout-guide-stage [role=status]{text-align:center;font-size:.78rem;line-height:1.3;color:var(--guide-muted)}
  .layout-guide h2{margin:0 0 6px;font-size:1.14rem;line-height:1.3}
  .layout-guide p{margin:0;color:var(--guide-muted);font-size:.86rem;line-height:1.45}
  .layout-guide-footer{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px 8px;margin-top:10px}
  .layout-guide-actions{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:6px;margin-inline-start:auto}
  .layout-guide button,.layout-guide select{color:inherit;background:var(--guide-sample);border-color:var(--guide-stroke)}
  .layout-guide button:focus-visible,.layout-guide select:focus-visible,.layout-guide summary:focus-visible{outline-color:var(--guide-accent)}
  .layout-guide-actions button,.layout-guide [data-guide-replay]{min-height:36px;padding-inline:11px;border-radius:999px;font-size:.82rem}
  .layout-guide [data-guide-replay]{color:var(--guide-muted);background:transparent;border-color:transparent;padding-inline:3px}
  .layout-guide [data-guide-try]{color:var(--guide-accent);background:#324e6b;border-color:transparent}
  .layout-guide [data-guide-close]{background:var(--guide-accent);color:#18263e;border-color:transparent}
  @media(pointer:coarse){.layout-guide-actions button,.layout-guide [data-guide-replay]{min-height:44px}}
  .guide-controls{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,132px),1fr));gap:4px 10px;margin-bottom:8px}
  .guide-controls .switch{min-height:40px}
  .guide-controls label[hidden]{display:none}
  .layout-guide:not([data-practice]) .guide-controls{display:block;margin-bottom:6px}
  .layout-guide input[type=checkbox],.layout-guide progress{accent-color:var(--guide-accent)}
  .guide-sample{display:grid;gap:7px;min-inline-size:0;padding:9px;border:1px solid var(--guide-stroke);border-radius:10px;background:var(--guide-sample)}
  .guide-product{display:flex;gap:7px;align-items:center;min-height:30px}
  .layout-guide:not([data-practice]) .guide-product+.guide-product{display:none}
  .guide-product .quantity{margin-inline-start:auto}
  .guide-sample ha-icon{--mdc-icon-size:17px}
  .guide-progress{width:100%;height:9px;accent-color:var(--primary-color,#176444)}
  .guide-tabs{display:flex;flex-wrap:wrap;gap:5px}
  .guide-tabs span{padding:4px 7px;border-radius:8px;background:var(--guide-stage);font-size:.78rem}
  .guide-tabs span:first-child{color:var(--guide-accent);font-weight:700}
  .guide-sample[data-theme=light]{color:#172820;background:#fff;color-scheme:light}
  .guide-sample[data-theme=dark]{color:#e9f3ed;background:#1e2a24;color-scheme:dark}
  .guide-sample[data-density=comfortable] .guide-product{min-height:47px}
  .guide-sample [hidden],.guide-tabs [hidden]{display:none}
  .layout-demo-card{--secondary-text-color:var(--guide-muted);min-inline-size:0;overflow:hidden;border:1px solid var(--guide-stroke);border-radius:12px;background:var(--guide-sample)}
  .layout-demo-card summary{display:block;cursor:pointer;list-style:none;min-height:44px}
  .layout-demo-card summary::-webkit-details-marker{display:none}
  .layout-demo-card summary:focus-visible{outline:2px solid var(--primary-color);outline-offset:-3px}
  .layout-demo-card .example{min-block-size:0;border:0;background:none}
  .layout-demo-card .example-item{background:var(--guide-stage);color:inherit}
  .layout-demo-card[open] .example-items,.layout-demo-card[open] .example-note{display:none}
  .layout-demo-mini{box-sizing:border-box;display:grid;grid-template-columns:30px minmax(0,1fr) 16px;gap:9px;align-items:center;min-height:46px;padding:6px 10px}
  .layout-demo-mini .basket{display:grid;place-items:center;width:30px;height:30px;border-radius:50%;color:var(--sm-mini-icon-color);background:color-mix(in srgb,currentColor 13%,transparent);--mdc-icon-size:18px}
  .layout-demo-mini .copy{display:flex;gap:4px 8px;align-items:baseline;min-width:0}
  .layout-demo-mini strong{flex:none;font-size:.91rem}
  .layout-demo-mini small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--secondary-text-color);font-size:.82rem}
  .layout-demo-arrow{--mdc-icon-size:16px;color:var(--secondary-text-color)}
  .layout-demo-card[open] .layout-demo-arrow{transform:rotate(90deg)}
  .layout-demo-card[open] summary{border-bottom:1px solid var(--guide-stroke)}
  .layout-demo-products{display:grid;gap:0;padding:0 10px}
  .layout-demo-products label{display:flex;align-items:center;gap:8px;min-height:44px}
  .layout-demo-products label+label{border-top:1px solid var(--guide-stroke)}
  .layout-demo-products input{accent-color:var(--primary-color,#176444)}
  .layout-demo-products input:checked+span{text-decoration:line-through;color:var(--secondary-text-color)}
  .motion-picker{margin:0}.motion-stage{display:grid;align-items:center;overflow:hidden;min-block-size:82px;padding:8px;border-radius:8px;border:1px solid var(--divider-color,#dce5dc);background:var(--secondary-background-color,#f6f7f2)}
  .motion-stage .example{min-block-size:0}.motion-actions{display:flex;gap:6px;flex-wrap:wrap}
  .effect-sample{display:flex;align-items:center;gap:7px;margin:0;padding:8px;border-inline-start:3px solid var(--primary-color,#176444);background:var(--card-background-color,#fff);border-radius:6px}
  .motion-actions button,.motion-label{display:flex;align-items:center;gap:6px}
  .motion-actions ha-icon,.motion-label ha-icon,.effect-sample ha-icon{--mdc-icon-size:18px;flex:none;color:var(--primary-color,#176444)}
  .motion-actions button:last-child:not(:disabled){color:var(--primary-color,#176444);border-color:var(--primary-color,#176444)}
  .store-options,.store-options form{display:grid;gap:7px}
  .store-options label{font-weight:650}
  .store-options ul{display:flex;flex-wrap:wrap;gap:6px;list-style:none;margin:0;padding:0}
  .store-options li{display:flex;align-items:center;min-width:0;gap:6px;padding-inline-start:8px;border:1px solid var(--divider-color,#dce5dc);border-radius:8px;overflow-wrap:anywhere}
  .store-options li button{border:0;min-height:36px;padding-inline:6px;flex:none}
  .store-add{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:6px}
  .store-options [role=status]:empty{display:none}
</style>`;

class ShopMateCardEditor extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({mode:'open'});
    this.motionDrafts={};
    this.motionAnimations={};
    this.shadowRoot.addEventListener('submit',event=>{
      if(event.target.id!=='item-store-form') return;
      event.preventDefault();
      this.addItemStore();
    });
    this.shadowRoot.addEventListener('change',event=>{
      const target=event.target;
      const guide=target.closest('.layout-guide');
      if(guide) {
        this.stopLayoutDemo();
        this.updateSectionGuide(guide,target.dataset.guideOption);
        return;
      }
      if(!target.dataset.motionChoice) { this.changeOption(target); return; }
      const name=target.dataset.motionChoice;
      this.motionDrafts[name]=target.value;
      this.shadowRoot.getElementById('symbol-'+name).innerHTML=icon(SM_MOTION_ICONS[target.value]);
      this.shadowRoot.getElementById('apply-'+name).disabled=target.value===this.savedMotion(name);
      this.previewMotion(name);
    });
    this.shadowRoot.addEventListener('click',event=>{
      const button=event.target.closest('button');
      if(event.target.closest('.layout-guide-stage')) this.stopLayoutDemo();
      if(button?.dataset.layoutChoice) {
        if(button.dataset.layoutChoice!==(this.config.fold_style || 'standard')) this.changeOption(button);
      }
      if(button?.dataset.guideOpen) this.openGuide(button.dataset.guideOpen);
      if(button?.hasAttribute('data-guide-replay')) this.playGuide(button.closest('dialog'));
      if(button?.hasAttribute('data-guide-try')) this.tryGuide(button.closest('dialog'));
      if(button?.hasAttribute('data-guide-close')) button.closest('dialog').close();
      if(button?.dataset.playMotion) this.previewMotion(button.dataset.playMotion);
      if(button?.dataset.applyMotion) {
        const name=button.dataset.applyMotion;
        const choice=this.shadowRoot.getElementById('choose-'+name);
        delete this.motionDrafts[name];
        choice.focus({preventScroll:true});
        this.changeOption({name,value:choice.value});
      }
      if(button?.dataset.removeStore!==undefined) {
        const stores=shoppingItemStores(this.config).filter((_,index)=>index!==Number(button.dataset.removeStore));
        this.updateConfig({...this.config,item_stores:stores},true);
      }
    });
  }
  setConfig(config) {
    if(JSON.stringify(this.config)===JSON.stringify(config)) return;
    for(const name of Object.keys(this.motionDrafts)) {
      if(this.config?.[name]!==config[name]) delete this.motionDrafts[name];
    }
    this.config={...config};
    this.render();
  }
  set hass(hass) {
    const languageChanged=this.homeLanguage!==hass?.language;
    this.homeLanguage=hass?.language;
    if(languageChanged) this.render();
  }
  disconnectedCallback() {
    this.shadowRoot.querySelector('dialog[open]')?.close();
    this.stopLayoutDemo();
  }
  changeOption(target) {
    const name=target.name;
    if(!name||!this.config) return;
    const config={...this.config};
    if(name==='show_stores'&&config.show_item_store==null) config.show_item_store=showShoppingItemStore(config);
    if(name==='tabs') {
      config.tabs=[...this.shadowRoot.querySelectorAll('input[name=tabs]:checked')].map(input=>input.value);
    } else if(target.type==='checkbox') config[name]=target.checked;
    else if(target.value.trim()) config[name]=target.value.trim();
    else delete config[name];
    const refresh=['language','fold_style','fold_rotate','tabs','fold_products','fold_color','fold_quantity','fold_motion','mini_icon','mini_color','mini_motion','effect','show_progress','show_quantity','show_item_store'].includes(name);
    this.updateConfig(config,refresh);
    if(name==='mini_motion') this.playMiniDemoIcon();
  }
  updateConfig(config,refresh) {
    this.config=config;
    if(refresh) this.render();
    this.dispatchEvent(new CustomEvent('config-changed',{detail:{config},bubbles:true,composed:true}));
  }
  addItemStore() {
    const input=this.shadowRoot.getElementById('item-store-name');
    const name=shoppingStoreName(input.value);
    const stores=shoppingItemStores(this.config);
    if(!name||stores.some(store=>normalize(store)===normalize(name))) {
      const pl=this.shadowRoot.querySelector('.form').lang==='pl';
      const status=this.shadowRoot.getElementById('item-store-status');
      status.textContent=name?(pl?'Ten sklep jest już na liście.':'This store is already listed.'):(pl?'Wpisz nazwę sklepu.':'Enter a store name.');
      input.focus({preventScroll:true});
      return;
    }
    this.updateConfig({...this.config,item_stores:[...stores,name]},true);
  }
  itemStoresEditor(text) {
    const stores=shoppingItemStores(this.config);
    const remove=text('Usuń sklep','Remove store');
    const entries=stores.map((name,index)=>'<li><span>'+esc(name)+'</span><button type="button" id="remove-item-store-'+index+'" data-remove-store="'+index+'" aria-label="'+remove+' · '+esc(name)+'">'+icon('mdi:close')+'</button></li>').join('');
    return '<div class="store-options section-options"><form id="item-store-form"><label for="item-store-name">'+text('Sklepy dostępne przy dodawaniu produktu','Stores available when adding an item')+'</label>'+
      '<div class="store-add"><input id="item-store-name" type="text" maxlength="60" placeholder="'+text('Nazwa sklepu','Store name')+'" required><button type="submit">'+text('Dodaj sklep','Add store')+'</button></div>'+
      '<p id="item-store-status" role="status"></p></form>'+
      (entries?'<ul>'+entries+'</ul>':'<p>'+text('Dodaj sklep, aby pokazać wybór przy produkcie.','Add a store to show the picker when adding an item.')+'</p>')+'</div>';
  }
  savedMotion(name) { return this.config[name]??SM_FOLD_DEFAULTS[name]??''; }
  previewMotion(name) {
    this.motionAnimations[name]?.forEach(animation=>animation.cancel());
    const value=this.motionDrafts[name]??this.savedMotion(name);
    if(value==='none'||matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const stage=this.shadowRoot.querySelector('[data-motion-stage="'+name+'"]');
    if(name==='fold_motion') {
      const tiles=this.config.fold_style==='tiles';
      this.motionAnimations[name]=[...stage.querySelectorAll('.example-item')].map((item,index)=>
        item.animate(foldMotionFrames(tiles),foldMotionTiming(value,index)));
    } else if(SM_EFFECT_FRAMES[value]) {
      this.motionAnimations[name]=[stage.querySelector('.effect-sample').animate(SM_EFFECT_FRAMES[value],{duration:540,easing:'ease-out'})];
    }
  }
  previewCard(layout,text) {
    if(layout==='mini') {
      const {glyph,colour}=miniAppearance(this.config);
      return '<div aria-hidden="true" class="example" data-layout="mini" style="--sm-mini-icon-color:'+colour+'"><div class="example-head">'+icon(glyph)+text('Zakupy · Mleko','Shopping · Milk')+icon('mdi:chevron-right')+'</div></div>';
    }
    const folded=layout!=='standard';
    const products=[['mdi:cup-outline',text('Mleko','Milk')],['mdi:carrot',text('Marchew','Carrots')]];
    const items=products.slice(0,folded?Number(this.config.fold_products || 2):2).map(([glyph,name])=>
      '<div class="example-item">'+icon(glyph)+'<span>'+name+'</span>'+(this.config[folded?'fold_quantity':'show_quantity']!==false?'<small>×1</small>':'')+'</div>').join('');
    const colour=Object.hasOwn(SM_FOLD_COLORS,this.config.fold_color)?this.config.fold_color:'category';
    return '<div aria-hidden="true" class="example" data-layout="'+layout+'" data-colour="'+colour+'"><div class="example-head">'+text('Zakupy','Shopping')+(folded?icon('mdi:chevron-down'):'')+'</div>'+
      (!folded&&this.config.show_progress!==false?'<div class="example-track"></div>':'')+'<div class="example-items">'+items+'</div>'+
      (folded?'<span class="example-note">'+text('Zobacz całą listę','View full list')+'</span>':'')+'</div>';
  }
  layoutDemo(layout,text) {
    const list='<div class="layout-demo-products"><label><input type="checkbox" data-demo-item="milk"><span>'+text('Mleko','Milk')+'</span></label>'+
      '<label><input type="checkbox" data-demo-item="carrots"><span>'+text('Marchew','Carrots')+'</span></label></div>';
    const {glyph,colour}=miniAppearance(this.config);
    const layoutPreview=layout==='mini'?'<span class="layout-demo-mini" style="--sm-mini-icon-color:'+colour+'"><span class="basket">'+icon(glyph)+'</span><span class="copy"><strong>'+
      text('Zakupy','Shopping')+'</strong><small>'+text('Mleko · +1','Milk · +1')+'</small></span><span class="layout-demo-arrow">'+icon('mdi:chevron-right')+'</span></span>':this.previewCard(layout,text);
    const full=layout==='standard';
    const sample=full?'<div class="layout-demo-card">'+list+'</div>':'<details class="layout-demo-card"><summary aria-label="'+
      text('Przykładowa lista zakupów','Sample shopping list')+'">'+layoutPreview+'</summary>'+list+'</details>';
    const heading=full?text('Odhacz produkt na liście','Check off an item'):text('Dotknij karty, aby rozwinąć listę','Tap the card to open the list');
    const description=full?text('Spróbuj odhaczyć produkt na przykładowej liście.','Try checking off a product in the sample list.'):
      text('Zobacz pełną listę zakupów. Dotknij nagłówka jeszcze raz, aby wrócić do podglądu.','See the full shopping list. Tap the header again to return to the preview.');
    return this.guideMarkup('layout',text(...SM_FOLD_STYLES[layout]),'mdi:basket-outline',heading,description,sample,text);
  }
  guideMarkup(section,label,glyph,heading,description,sample,text) {
    const launch=text('Pokaż, jak działa','Show how it works');
    return '<button type="button" class="layout-guide-launch" data-guide-open="'+section+'" aria-label="'+launch+' · '+text(...SM_EDITOR_SECTIONS[section])+'">'+icon('mdi:play-circle-outline')+launch+'</button>'+
      '<dialog id="'+section+'-guide" class="layout-guide" aria-labelledby="'+section+'-guide-title"><div class="layout-guide-label">'+icon(glyph)+label+'</div>'+
      '<div class="layout-guide-stage"><div>'+sample+'</div><span role="status"></span><span class="layout-guide-touch" aria-hidden="true"></span></div>'+
      '<h2 id="'+section+'-guide-title">'+heading+'</h2><p>'+description+'</p>'+
      '<div class="layout-guide-footer"><button type="button" data-guide-replay>'+text('Powtórz pokaz','Replay demo')+'</button>'+
      '<div class="layout-guide-actions"><button type="button" data-guide-try>'+text('Wypróbuj','Try it')+'</button>'+
      '<button type="button" data-guide-close autofocus>'+text('Gotowe','Done')+'</button></div></div></dialog>';
  }
  sectionGuide(section,text) {
    const check=(name,label,on=false)=>'<label class="switch"><input type="checkbox" data-guide-option="'+name+'"'+(on?' checked':'')+'> '+label+'</label>';
    const select=(name,label,choices,initial)=>'<label class="field">'+label+'<select data-guide-option="'+name+'">'+choices.map(([value,caption])=>
      '<option value="'+value+'"'+(value===initial?' selected':'')+'>'+caption+'</option>').join('')+'</select></label>';
    const controls=content=>'<div class="guide-controls">'+content+'</div>';
    const label=text(...SM_EDITOR_SECTIONS[section]);
    if(section==='shopping') {
      const options=Object.entries(SM_DISPLAY_OPTIONS).map(([key,labels])=>check(key,text(...labels),key==='show_quantity')).join('');
      const list=text('Główna lista','Main list');
      const sample=controls(options)+'<div class="guide-sample"><strong>'+text('Zakupy','Shopping')+'</strong>'+
        '<label class="field" data-guide-show="show_stores">'+text('Lista zakupów','Shopping list')+'<select><option>'+list+'</option><option>'+text('Na weekend','Weekend')+'</option></select></label>'+
        '<progress class="guide-progress" data-guide-show="show_progress" max="3" value="1" aria-label="'+text('Postęp zakupów','Shopping progress')+'"></progress>'+
        '<div class="guide-product"><span data-guide-show="show_photos">'+icon('mdi:bottle-soda-outline')+'</span><span>'+text('Mleko','Milk')+'</span>'+
        '<span class="quantity" data-guide-show="show_quantity">×2</span><span data-guide-show="show_remove" role="img" aria-label="'+text('Usuń produkt','Remove item')+'">'+
        icon('mdi:trash-can-outline')+'</span></div>'+
        '<label class="field" data-guide-show="show_item_store">'+text('Sklep dla produktu','Store for the item')+'<select><option>'+text('Wybierz sklep','Choose a store')+
        '</option><option>Lidl</option><option>Tesco</option></select></label></div>';
      return this.guideMarkup(section,label,'mdi:format-list-checks',text('Wybierz, co wyświetla lista','Choose what the list displays'),
        text('Włącz pola nad przykładem, aby zobaczyć pasek postępu, ilości, zdjęcie, przycisk usuwania oraz wybór listy i sklepu. W edytorze możesz dopisać własne sklepy.',
          'Toggle the options above the sample to see progress, quantities, a photo, the remove button, and the list and store pickers. The editor lets you add your own stores.'),sample,text);
    }
    if(section==='tabs') {
      const options=SM_OPTIONAL_TABS.map(key=>check(key,text(...SM_TAB_LABELS[key]),key==='wallet'||key==='inventory')).join('');
      const tabs=SM_OPTIONAL_TABS.map(key=>'<span data-guide-show="'+key+'">'+text(...SM_TAB_LABELS[key])+'</span>').join('');
      const sample=controls(options)+'<div class="guide-sample"><div class="guide-tabs"><span>'+text('Zakupy','Shopping')+'</span>'+tabs+'</div></div>';
      return this.guideMarkup(section,label,'mdi:tab',text('Dodaj zakładkę do karty','Add a tab to the card'),
        text('Zaznacz zakładkę i zobacz, gdzie pojawi się obok zakupów. Zakupy są zawsze widoczne.',
          'Select a tab to see where it appears next to Shopping. Shopping is always available.'),sample,text);
    }
    const options=select('language',text('Język','Language'),[['pl','Polski'],['en','English']],text('pl','en'))+
      select('theme',text('Motyw','Theme'),[['auto',text('Systemowy','System')],['light',text('Jasny','Light')],['dark',text('Ciemny','Dark')]],'auto')+
      select('density',text('Odstępy listy','List density'),[['compact',text('Zwarte','Compact')],['comfortable',text('Wygodne','Comfortable')]],'compact')+
      select('effect',text('Animacja potwierdzeń','Confirmation animation'),Object.entries(SM_EFFECTS).map(([value,names])=>[value,text(...names)]),'pulse');
    const sample=controls(options)+'<div class="guide-sample"><strong data-guide-label="title"></strong><div class="guide-product" data-guide-label="milk"></div>'+
      '<div class="guide-product" data-guide-label="carrots"></div><span data-guide-label="confirmation"></span></div>';
    return this.guideMarkup(section,label,'mdi:palette-outline',text('Sprawdź wygląd przed zapisem','Preview the appearance before saving'),
      text('Zmień język, motyw, odstępy lub animację. W edytorze kliknij „Użyj tej animacji”, aby zapisać efekt w ustawieniach karty.',
        'Change the language, theme, spacing, or animation. In the editor, choose “Use this animation” to keep the effect in the card settings.'),sample,text);
  }
  updateSectionGuide(dialog,changed) {
    if(dialog.id==='layout-guide') return;
    if(dialog.id!=='appearance-guide') {
      for(const option of dialog.querySelectorAll('[data-guide-option]')) {
        dialog.querySelector('[data-guide-show="'+option.dataset.guideOption+'"]').hidden=!option.checked;
      }
      return;
    }
    const value=name=>dialog.querySelector('[data-guide-option="'+name+'"]').value;
    const sample=dialog.querySelector('.guide-sample');
    sample.dataset.theme=value('theme');
    sample.dataset.density=value('density');
    sample.lang=value('language');
    const copy=sample.lang==='pl'?{title:'Zakupy',milk:'Mleko',carrots:'Marchew',confirmation:'Dodano produkt do listy'}:
      {title:'Shopping',milk:'Milk',carrots:'Carrots',confirmation:'Added an item to the list'};
    for(const target of sample.querySelectorAll('[data-guide-label]')) target.textContent=copy[target.dataset.guideLabel];
    const frames=SM_EFFECT_FRAMES[value('effect')];
    if(changed==='effect'&&frames&&!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.layoutDemoAnimation=sample.querySelector('[data-guide-label="confirmation"]').animate(frames,{duration:540,easing:'ease-out'});
    }
  }
  playMiniDemoIcon(inGuide=false) {
    const motion=this.config.mini_motion??SM_FOLD_DEFAULTS.mini_motion;
    const basket=this.shadowRoot.querySelector(inGuide?'.layout-demo-mini .basket':'#layout-mini .example-head>ha-icon');
    if(!basket||!Object.hasOwn(SM_MINI_FRAMES,motion)||matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    basket.getAnimations().forEach(animation=>animation.cancel());
    basket.animate(SM_MINI_FRAMES[motion],{duration:550,easing:'ease-in-out'});
  }
  stopLayoutDemo() {
    clearTimeout(this.layoutDemoTimer);
    this.layoutDemoAnimation?.cancel();
    this.shadowRoot.querySelector('.layout-demo-mini .basket')?.getAnimations().forEach(animation=>animation.cancel());
  }
  openGuide(section) {
    const dialog=this.shadowRoot.getElementById(section+'-guide');
    dialog.showModal();
    dialog.addEventListener('close',()=>this.stopLayoutDemo(),{once:true});
    this.playGuide(dialog);
  }
  playGuide(dialog) {
    this.stopLayoutDemo();
    const pl=this.shadowRoot.querySelector('.form').lang==='pl';
    const status=dialog.querySelector('[role=status]');
    const section=dialog.id.replace('-guide','');
    const demoOption={shopping:'show_progress',tabs:'products',appearance:'theme'}[section];
    const details=dialog.querySelector('details');
    const product=dialog.querySelector('[data-demo-item]');
    dialog.removeAttribute('data-practice');
    for(const control of dialog.querySelectorAll('[data-guide-option]')) {
      control.closest('label').hidden=control.dataset.guideOption!==demoOption;
      if(control.type==='checkbox') control.checked=control.defaultChecked;
      else control.selectedIndex=[...control.options].findIndex(option=>option.defaultSelected);
    }
    for(const checkbox of dialog.querySelectorAll('[data-demo-item]')) checkbox.checked=false;
    if(details) details.open=false;
    this.updateSectionGuide(dialog);
    const instructions={
      layout:details?
        [['Dotknij nagłówka „Zakupy”.','Tap the Shopping header.'],['Otworzyła się pełna lista.','The full list is open.']]:
        [['Dotknij pola obok mleka.','Tap the box next to Milk.'],['Produkt został odhaczony.','The item is checked off.']],
      shopping:[['Włącz „Pasek postępu”.','Turn on Progress bar.'],['Pasek pojawił się na liście.','The progress bar is now on the list.']],
      tabs:[['Zaznacz „Katalog”.','Select Catalogue.'],['Katalog pojawił się obok zakupów.','Catalogue is now next to Shopping.']],
      appearance:[['Wybierz „Ciemny” w polu Motyw.','Choose Dark in the Theme field.'],['Przykładowa karta zmieniła motyw.','The sample card switched theme.']],
    };
    const [before,after]=instructions[section];
    status.textContent=before[pl?0:1];
    if(matchMedia('(prefers-reduced-motion: reduce)').matches) {
      dialog.querySelector('[data-guide-replay]').hidden=true;
      return;
    }
    const option=demoOption&&dialog.querySelector('[data-guide-option="'+demoOption+'"]');
    const target=option||details?.querySelector('summary')||product;
    this.layoutDemoTimer=setTimeout(()=>{
      this.pointAtGuideControl(dialog,target);
      this.layoutDemoTimer=setTimeout(()=>{
        if(details) details.open=true;
        else if(product) product.checked=true;
        else if(option.type==='checkbox') option.checked=true;
        else option.value='dark';
        if(section==='layout') this.playMiniDemoIcon(true);
        this.updateSectionGuide(dialog);
        status.textContent=after[pl?0:1];
      },1300);
    },1500);
  }
  pointAtGuideControl(dialog,target) {
    const stage=dialog.querySelector('.layout-guide-stage').getBoundingClientRect();
    const control=target.getBoundingClientRect();
    const touch=dialog.querySelector('.layout-guide-touch');
    const x=control.left-stage.left+Math.min(control.width/2,36)-13;
    const y=control.top-stage.top+(control.height-22)/2;
    const start=Math.min(stage.width-28,x+70);
    this.layoutDemoAnimation=touch.animate([
      {transform:'translate('+start+'px,'+(y+12)+'px)',opacity:0},
      {transform:'translate('+start+'px,'+(y+12)+'px)',opacity:.85,offset:.16},
      {transform:'translate('+x+'px,'+y+'px)',opacity:.9,offset:.63},
      {transform:'translate('+x+'px,'+y+'px) scale(.72)',opacity:1,offset:.78},
      {transform:'translate('+x+'px,'+y+'px) scale(1.3)',opacity:0},
    ],{duration:1700,easing:'ease-in-out'});
  }
  tryGuide(dialog) {
    this.stopLayoutDemo();
    dialog.setAttribute('data-practice','');
    for(const label of dialog.querySelectorAll('.guide-controls label')) label.hidden=false;
    dialog.querySelector('[role=status]').textContent=this.shadowRoot.querySelector('.form').lang==='pl'?'Teraz spróbuj samodzielnie.':'Now try it yourself.';
    const control=dialog.querySelector('[data-guide-option]');
    if(control) {
      control.focus({preventScroll:true});
      return;
    }
    const details=dialog.querySelector('details');
    if(details) details.open=true;
    const product=dialog.querySelector('[data-demo-item]');
    product.checked=false;
    product.focus({preventScroll:true});
  }
  motionPicker(name,label,choices,text) {
    const value=this.motionDrafts[name]??this.savedMotion(name);
    const options=choices.map(([id,caption])=>'<option value="'+id+'"'+(id===value?' selected':'')+'>'+caption+'</option>').join('');
    const layout=name==='fold_motion'&&['rows','tiles'].includes(this.config.fold_style)?this.config.fold_style:'standard';
    const sample=name==='fold_motion'?this.previewCard(layout,text):'<p class="effect-sample">'+icon('mdi:check-circle-outline')+text('Dodano produkt do listy','Added an item to the list')+'</p>';
    const symbol='<span id="symbol-'+name+'">'+icon(SM_MOTION_ICONS[value] || SM_MOTION_ICONS[''])+'</span>';
    return '<div class="motion-picker"><label class="field" for="choose-'+name+'"><span class="motion-label">'+symbol+label+'</span><select id="choose-'+name+'" data-motion-choice="'+name+'">'+options+'</select></label>'+
      '<div class="motion-stage" data-motion-stage="'+name+'">'+sample+'</div>'+
      '<p>'+text('Sprawdź efekt w podglądzie, a następnie zatwierdź wybór.','Preview the effect, then apply your choice.')+'</p>'+
      '<div class="motion-actions"><button id="play-'+name+'" type="button" data-play-motion="'+name+'">'+icon('mdi:play-circle-outline')+text('Odtwórz podgląd','Play preview')+'</button>'+
      '<button id="apply-'+name+'" type="button" data-apply-motion="'+name+'"'+(value===this.savedMotion(name)?' disabled':'')+'>'+icon('mdi:check')+text('Użyj tej animacji','Use this animation')+'</button></div></div>';
  }
  render() {
    if(!this.config) return;
    this.shadowRoot.querySelector('dialog[open]')?.close();
    const config=this.config;
    const language=config.language==='auto'?this.homeLanguage:config.language || this.homeLanguage;
    const pl=String(language || 'en').split('-')[0]==='pl';
    const text=(polish,english)=>pl?polish:english;
    const tabs=Array.isArray(config.tabs)?config.tabs:SM_DEFAULT_TABS;
    const toggles=Object.entries(SM_DISPLAY_OPTIONS).filter(([key])=>key!=='show_photos').map(([key,labels])=>{
      const enabled=key==='show_item_store'?showShoppingItemStore(config):config[key]!==false;
      return '<label class="switch"><input type="checkbox" name="'+key+'"'+(enabled?' checked':'')+'> '+text(...labels)+'</label>';
    }).join('');
    const tabFields=SM_OPTIONAL_TABS.map(key=>'<label class="switch"><input type="checkbox" name="tabs" value="'+key+'"'+(tabs.includes(key)?' checked':'')+'> '+text(...SM_TAB_LABELS[key])+'</label>').join('');
    const select=(name,label,choices,fallback='')=>'<label class="field">'+label+'<select name="'+name+'">'+choices.map(([value,caption])=>'<option value="'+value+'"'+((String(config[name]??SM_FOLD_DEFAULTS[name]??fallback))===value?' selected':'')+'>'+caption+'</option>').join('')+'</select></label>';
    const pick=(name,label,choices)=>select(name,label,Object.entries(choices).map(([value,translation])=>[value,text(...translation)]));
    const check=(name,label,defaultOn)=>'<label class="switch"><input type="checkbox" name="'+name+'"'+((config[name]??defaultOn)?' checked':'')+'> '+label+'</label>';
    const folded=['rows','tiles'].includes(config.fold_style);
    const layout=Object.hasOwn(SM_FOLD_STYLES,config.fold_style)?config.fold_style:'standard';
    const layouts=Object.entries(SM_FOLD_STYLES).map(([value,labels])=>
      '<button class="layout-option" id="layout-'+value+'" type="button" name="fold_style" value="'+value+'" data-layout-choice="'+value+'" aria-pressed="'+(value===(config.fold_style || 'standard'))+'">'+
      this.previewCard(value,text)+'<strong>'+text(...labels)+'</strong><small>'+text(...SM_LAYOUT_DESCRIPTIONS[value])+'</small></button>').join('');
    const foldSettings=folded?
      select('fold_products',text('Produkty w podglądzie','Preview products'),[['1','1'],['2','2']])+
      pick('fold_color',text('Kolor podglądu','Preview colour'),SM_FOLD_COLORS)+
      check('fold_quantity',text('Pokaż ilości w podglądzie','Show quantities in preview'),true)+
      check('fold_check',text('Odhaczanie w podglądzie','Check off products in preview'),true)+
      check('fold_arrows',text('Pokaż strzałki przewijania','Show page arrows'),true)+
      check('fold_start_open',text('Otwieraj pełną listę na start','Start with full list open'),false)+
      check('fold_rotate',text('Zmieniaj produkty automatycznie','Rotate products automatically'),false)+
      (config.fold_rotate===true?select('fold_interval',text('Zmieniaj co','Rotate every'),SM_FOLD_INTERVALS.map(value=>[value,value+' s'])):'')+
      this.motionPicker('fold_motion',text('Animacja zwijanego podglądu','Collapsible preview animation'),Object.entries(SM_FOLD_MOTIONS).map(([value,labels])=>[value,text(...labels)]),text):'';
    const profile=text('Z profilu','Use profile');
    const miniSettings=config.fold_style==='mini'?
      pick('mini_icon',text('Ikona koszyka','Basket icon'),SM_MINI_ICONS)+
      pick('mini_color',text('Kolor ikony z produktami','Icon colour when list has items'),SM_MINI_COLORS)+
      pick('mini_motion',text('Animacja ikony','Icon animation'),SM_MINI_MOTIONS)+
      (config.mini_motion!=='none'?check('mini_idle',text('Animuj też co 20 s, nawet przy pustej liście','Also animate every 20 s, even when the list is empty'),false):'')+
      check('fold_start_open',text('Otwieraj pełną listę na start','Start with full list open'),false):'';
    const active=this.shadowRoot.activeElement;
    this.stopLayoutDemo();
    this.shadowRoot.innerHTML=SM_EDITOR_STYLE+
      '<div class="form" lang="'+(pl?'pl':'en')+'"><label class="field">'+text('Tytuł karty','Card title')+'<input type="text" name="title" value="'+esc(config.title||'')+'" placeholder="ShopMate"></label>'+
      '<fieldset><legend>'+text(...SM_EDITOR_SECTIONS.layout)+'</legend><div class="layout-options">'+layouts+'</div>'+this.layoutDemo(layout,text)+'<div class="grid section-options">'+
      select('card_size',text('Rozmiar karty','Card size'),Object.entries(SM_CARD_SIZES).map(([value,{labels}])=>[value,text(...labels)]),'standard')+
      foldSettings+miniSettings+'</div></fieldset>'+
      '<fieldset><legend>'+text(...SM_EDITOR_SECTIONS.shopping)+'</legend>'+this.sectionGuide('shopping',text)+'<p>'+text('Wybierz przyciski i informacje widoczne przy zakupach.','Choose the controls and information shown while shopping.')+'</p><div class="grid">'+toggles+'</div>'+
      select('product_art',text('Ilustracje produktów','Product artwork'),[['photos',text('Zdjęcia produktów','Product photos')],['retailer',text('Zdjęcia z Lidl i Tesco (online)','Lidl and Tesco photos (online)')],['icons',text('Ikony kategorii','Category icons')],['none',text('Bez ilustracji','No artwork')]],config.show_photos===false?'none':'photos')+
      (showShoppingItemStore(config)?this.itemStoresEditor(text):'')+'</fieldset>'+
      '<fieldset><legend>'+text(...SM_EDITOR_SECTIONS.tabs)+'</legend>'+this.sectionGuide('tabs',text)+'<p>'+text('Zakupy są zawsze dostępne. Wybierz dodatkowe zakładki na karcie.','Shopping is always available. Choose which other tabs appear on the card.')+'</p><div class="grid">'+tabFields+'</div></fieldset>'+
      '<fieldset><legend>'+text(...SM_EDITOR_SECTIONS.appearance)+'</legend>'+this.sectionGuide('appearance',text)+'<div class="grid">'+
      select('language',text('Język','Language'),[['',profile],['auto',text('Z Home Assistant','Use Home Assistant language')],['pl','Polski'],['en','English']])+
      select('theme',text('Motyw','Theme'),[['',profile],['auto',text('Systemowy','System')],['light',text('Jasny','Light')],['dark',text('Ciemny','Dark')]])+
      select('density',text('Odstępy listy','List density'),[['',profile],['compact',text('Zwarte','Compact')],['comfortable',text('Wygodne','Comfortable')]])+
      '</div><div class="section-options">'+this.motionPicker('effect',text('Animacja potwierdzeń','Confirmation animation'),[['',profile],...Object.entries(SM_EFFECTS).map(([value,labels])=>[value,text(...labels)])],text)+'</div></fieldset></div>';
    const matching=active?.id?this.shadowRoot.getElementById(active.id):[...this.shadowRoot.querySelectorAll('[name]')].find(element=>element.name===active?.name&&(active?.name!=='tabs'||element.value===active.value));
    matching?.focus({preventScroll:true});
  }
}

class ShopMateAppCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({mode:'open'});
    this.page = 'shopping';
    this.items = [];
    this.query = '';
    this.category = '';
    this.settings = {language:'auto',theme:'auto',photos:true,showRemove:true,size:'compact',categoryOrder:[],homeOrder:[],homeHidden:[]};
    try { Object.assign(this.settings, JSON.parse(localStorage.getItem('shopmate-app-card') || '{}')); } catch {}
    this.shadowRoot.innerHTML = style + responsiveStyle + compactShoppingStyle + '<div class="app sm-redesign"><header></header><nav></nav><main></main><dialog></dialog></div>';
    this.root = this.shadowRoot.querySelector('.app');
    this.main = this.root.querySelector('main');
    this.navigation=this.root.querySelector('nav');
    this.expandedShoppingLists=new Set();
    this.foldItems=[];
    this.foldPage=0;
    this.dialog = this.root.querySelector('dialog');
    this.dialog.addEventListener('close',()=>{ if(this.eanCamera && this.dialog.contains(this.eanCamera.video))this.stopEANCamera(); this.dialog.classList.remove('wallet-checkout','wallet-editor','sm-product-preview'); });
    this.root.addEventListener('click', event => this.clickAction(event));
    this.root.addEventListener('input', event => {
      if (event.target.id === 'search') { this.query = event.target.value; this.renderCatalogue(); }
      if(event.target.id==='sm-product-input') {
        this.syncCompactDraftProduct(event.target.form);
        this.paintShoppingSuggestions(event.target);
      }
    });
    this.root.addEventListener('keydown',event=>this.handleShoppingSuggestionKey(event));
    this.root.addEventListener('keydown',event=>{
      if(event.target.matches('.sm-fold-items[data-paged]')&&(event.key==='ArrowLeft'||event.key==='ArrowRight')) {
        event.preventDefault();
        this.changeFoldPage(event.key==='ArrowRight'?1:-1);
        return;
      }
      const controls=event.target.closest('.sm-row-quantity');
      if(event.key!=='Escape'||!controls||!this.compactQuantity) return;
      event.preventDefault();
      controls.querySelector('.sm-qty-toggle').focus({preventScroll:true});
      this.compactQuantity=null;
      this.paintCompactShopping();
    });
    this.root.addEventListener('pointerdown',event=>{
      if(event.target.closest('#sm-product-suggestions [role=option]')) event.preventDefault();
      if(event.isPrimary&&event.pointerType!=='mouse'&&event.target.closest('.sm-fold-items[data-paged]')) {
        this.foldSwipe={id:event.pointerId,x:event.clientX,y:event.clientY};
      }
    });
    this.root.addEventListener('pointerup',event=>this.finishFoldSwipe(event));
    this.root.addEventListener('pointercancel',event=>{
      if(this.foldSwipe?.id===event.pointerId) this.foldSwipe=null;
    });
    this.root.addEventListener('click',event=>{
      if(event.detail>0&&event.target.closest('.sm-fold-items')&&performance.now()<this.foldSwipedUntil) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    },true);
    this.root.addEventListener('focusout',event=>{
      if(event.target.id==='sm-product-input'&&!event.relatedTarget?.closest('#sm-product-suggestions')) this.closeShoppingSuggestions(event.target);
    });
    this.root.addEventListener('change', event => this.change(event.target));
    this.root.addEventListener('submit', event => this.submit(event));
    this.root.addEventListener('error', event => { if (event.target.tagName === 'IMG' && !event.target.matches('.sm-thumb')) event.target.hidden = true; }, true);
  }

  static getStubConfig() { return {tabs:[],card_size:'small'}; }
  static getConfigElement() { return document.createElement('shopmate-app-card-editor'); }
  get cardSizePreset() {
    const size=this.cardOptions?.card_size;
    return Object.hasOwn(SM_CARD_SIZES,size)?size:'standard';
  }
  get foldStyle() {
    const style=this.cardOptions?.fold_style;
    return Object.hasOwn(SM_FOLD_STYLES,style)?style:'standard';
  }
  get foldShowsPreview() { return this.page==='shopping'&&this.foldStyle!=='standard'&&!this.foldOpen; }
  get foldProductLimit() { return Number(this.cardOptions?.fold_products)===1?1:2; }
  get foldAnimationStyle() {
    const value=this.cardOptions?.fold_motion;
    return ['smooth','spring','none'].includes(value)?value:'smooth';
  }
  getCardSize() { return this.foldShowsPreview?(this.foldStyle==='mini'?1:2):SM_CARD_SIZES[this.cardSizePreset].estimate; }
  get cardTabs() {
    const tabs=Array.isArray(this.cardOptions?.tabs)?this.cardOptions.tabs:SM_DEFAULT_TABS;
    return ['shopping',...SM_OPTIONAL_TABS.filter(tab=>tabs.includes(tab))];
  }
  get cardPhotos() {
    const mode=this.cardOptions?.product_art;
    if(mode) return mode==='photos'||mode==='retailer';
    return this.cardOptions?.show_photos ?? this.settings.photos;
  }
  get cardAppearance() {
    return {...this.settings.appearance,...(this.cardOptions?.density?{density:this.cardOptions.density}:{}),...(this.cardOptions?.effect?{effect:this.cardOptions.effect}:{})};
  }
  setConfig(config) {
    const previousStyle=this.foldStyle;
    const previousStart=this.cardOptions?.fold_start_open===true;
    this.cardOptions={...config};
    if(previousStyle!==this.foldStyle||previousStart!==(config.fold_start_open===true)) {
      this.foldOpen=config.fold_start_open===true;
      this.foldPage=0;
    }
    if(previousStyle!==this.foldStyle) {
      this.miniListState=null;
      this.miniArrivalPending=false;
    }
    this.title=config.title || 'ShopMate';
    this.cardShowRemove=typeof config.show_remove==='boolean'?config.show_remove:undefined;
    if(!this.cardTabs.includes(this.page)) this.page='shopping';
    this.render();
  }
  set hass(value) {
    const previous = this._hass;
    if(this._hass?.user?.id!==value?.user?.id){this.walletCards={};this.walletQuery='';this.walletRemoved='';this.walletMessage='';if(this.dialog.open)this.dialog.close();}
    this._hass = value;
    if (previous?.user?.id !== value?.user?.id) {
      void this.loadProfile();
      void this.loadCompactProgress();
    }
    const sensor = value?.states?.[SENSOR] || Object.values(value?.states || {}).find(state=>state.attributes?.shopmate_catalogue === true);
    const todo = sharedList(value?.states);
    this.todoListId = todo?.entity_id;
    const appearanceChanged = previous?.themes?.darkMode !== value?.themes?.darkMode || previous?.language !== value?.language;
    if (sensor !== this.sensor || appearanceChanged || !previous) {
      if (sensor !== this.sensor) this.searchIndex = null;
      this.sensor = sensor;
      this.render();
    }
    if (todo !== this.todo || !previous) {
      this.todo = todo;
      if (this.isConnected) void this.refresh();
    }
  }
  notifyRelatedChange(scope) {
    const user = this._hass?.user?.id;
    if (user) this.recipeUpdates?.postMessage({scope, user});
  }
  async callRecipeWS(message) {
    const response = await this._hass.callWS(message);
    const user = this._hass.user?.id;
    if (user && message.type === 'shopmate/recipes/update') {
      this.recipeUpdates?.postMessage({user});
    }
    if (message.operation && message.type === 'shopmate/recipes/stock') this.notifyRelatedChange('inventory');
    if (message.type === 'shopmate/recipes/queue_missing') this.notifyRelatedChange('stores');
    return response;
  }
  refreshRecipes() {
    const host = this.main.querySelector('#recipes-panel');
    if (!host) return;
    const dialog = host.querySelector('dialog[open]');
    if (!dialog) {
      this.renderRecipesPanel();
    } else if (this.recipeRefreshDialog !== dialog) {
      this.recipeRefreshDialog = dialog;
      dialog.addEventListener('close', () => {
        if (this.recipeRefreshDialog === dialog) this.recipeRefreshDialog = undefined;
        if (host.isConnected) this.renderRecipesPanel();
      }, {once: true});
    }
  }
  connectedCallback() {
    if (typeof BroadcastChannel === 'function') {
      this.recipeUpdates = new BroadcastChannel('shopmate:recipe-updates');
      this.recipeUpdates.onmessage = ({data}) => {
        if (data?.scope) {
          if (data.user !== this._hass?.user?.id) return;
          if (data.scope === 'inventory') {
            if (this.loadingInventory) this.inventorySyncPending = true;
            else void this.loadInventory();
          }
          if (data.scope === 'stores') {
            if (this.loadingStores) this.storeSyncPending = true;
            else void this.loadStoreLists();
          }
          return;
        }
        if (data?.user && data.user === this._hass?.user?.id) this.refreshRecipes();
      };
    }
    this.render(); void this.refresh();
    void this.loadProfile();
    void this.loadCompactProgress();
    void this.loadStoreLists();
    this.cameraVisibility = () => { if (document.hidden) this.stopEANCamera(); };
    document.addEventListener('visibilitychange',this.cameraVisibility);
    this.storeTimer = setInterval(() => { void this.loadStoreLists(); if(this.page==='inventory')void this.loadInventory(); },4000);
  }
  disconnectedCallback() {
    this.recipeUpdates?.close();
    this.recipeUpdates = undefined;
    clearTimeout(this.foldTimer);
    this.foldTimer=null;
    this.foldResize?.cancel();
    clearTimeout(this.miniTimer);
    this.miniTimer=null;
    this.miniAnimation?.cancel();
    this.miniListState=null;
    this.miniArrivalPending=false;
    clearInterval(this.storeTimer);
    clearTimeout(this.compactProgressTimer);
    document.removeEventListener('visibilitychange',this.cameraVisibility);
    this.stopEANCamera();
  }
  get data() { return this.sensor?.attributes || {}; }
  get products() { return array(this.data.products); }
  get pending() { return this.items.filter(item => item.status !== 'completed'); }
  get language() {
    const language = this.cardOptions?.language || this.settings.language;
    const effective=language==='auto'?this._hass?.language:language;
    return String(effective).toLowerCase().split(/[-_]/)[0] === 'pl' ? 'pl' : 'en';
  }
  t(index) { return COPY[this.language][index]; }
  button(label, action, key = '', primary = false) {
    const glyph={add:'mdi:basket-plus-outline','stock-product':'mdi:package-variant-plus','stock-package':'mdi:package-variant-plus','add-package':'mdi:basket-plus-outline',bought:'mdi:check',edit:'mdi:pencil-outline',remove:'mdi:trash-can-outline',cancel:'mdi:close',refresh:'mdi:refresh','go-scanner':'mdi:barcode-scan'}[action] || ({shopping:'mdi:cart-outline',inventory:'mdi:fridge-outline'}[key] && action==='navigate' ? {shopping:'mdi:cart-outline',inventory:'mdi:fridge-outline'}[key] : '');
    return '<button type="button" class="btn'+(primary?' primary':'')+'" data-do="'+esc(action)+'" data-key="'+esc(key)+'">'+(glyph?icon(glyph):'')+esc(label)+'</button>';
  }
  empty() { return '<p class="empty">'+this.t(28)+'</p>'; }
  art(product) {
    const category = array(this.data.categories).find(item => item.id === product?.category);
    let photo = '';
    if (this.cardPhotos && product?.image_url) {
      try {
        const url = new URL(product.image_url, document.baseURI);
        if (url.origin === window.location.origin && ['https:','http:'].includes(url.protocol)) photo = '<img src="'+esc(url.href)+'" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">';
      } catch {}
    }
    const glyph = category?.icon;
    const fallbackIcon = glyph ? (glyph.includes(':') ? glyph : 'mdi:' + glyph) : 'mdi:basket-outline';
    return '<div class="art">'+icon(fallbackIcon)+photo+'</div>';
  }
  productGrid(products, reason = null) {
    return products.length ? '<div class="grid">'+products.map(product => {
      const learning = this.data.learning?.[product.id];
      return '<article class="tile">'+this.art(product)+'<div class="body"><h3>'+esc(product.name)+'</h3><small>'+esc(product.category_name || product.category)+'</small>'+
        (this.page !== 'products' && learning?.favorite_variant ? '<small>'+esc(learning.favorite_variant)+'</small>' : '')+
        (this.favoriteStore(product) ? '<small>'+esc(this.storeCopy.favorite+' '+this.favoriteStore(product))+'</small>' : '')+
        (reason ? '<small>'+esc(reason(product, learning))+'</small>' : '')+
        this.button(this.t(13),'add',product.id,true)+(this.page==='products'?this.button(this.invText.add,'stock-product',product.id):'')+'</div></article>';
    }).join('')+'</div>' : this.empty();
  }
  get favorites() {
    return this.products.filter(p => this.data.learning?.[p.id]?.records > 0)
      .sort((a,b) => this.data.learning[b.id].records - this.data.learning[a.id].records);
  }
  get recentlyBought() {
    const products = new Map(this.products.map(product => [product.id, product]));
    const purchases = array(this.data.history).filter(record => record.type === 'purchased');
    purchases.sort((a,b) => String(b.date || '').localeCompare(String(a.date || '')));
    return [...new Set(purchases.map(record => record.product_id))].map(id => products.get(id)).filter(Boolean);
  }
  get suggestions() {
    const onList = new Set(this.pending.map(item => this.findProduct(this.parseItem(item).name)?.id));
    const frequent = new Set(this.favorites.filter(product => this.data.learning[product.id].records > 1));
    return [...new Set([...frequent,...this.recentlyBought])].filter(product => !onList.has(product.id));
  }
  get categories() {
    const categories = new Map(array(this.data.categories).map(item => [item.id,item]));
    for (const product of this.products) {
      if (product.category && !categories.has(product.category)) {
        categories.set(product.category,{id:product.category,name:product.category_name || product.category});
      }
    }
    const order = array(this.settings.categoryOrder);
    return [...categories.values()].sort((a,b) => {
      const position = id => order.includes(id) ? order.indexOf(id) : order.length;
      return position(a.id)-position(b.id);
    });
  }
  findProduct(name) {
    const target = normalize(name).trim();
    if (!target) return undefined;
    return this.products.find(product => [product.name,product.original_name,...array(product.aliases)]
      .some(label => normalize(label).trim() === target));
  }
  shoppingGroups(items) {
    if (!items.length) return this.empty();
    const groups = new Map();
    const categories = this.categories;
    const ids = new Set(categories.map(category => category.id));
    for (const item of items) {
      const category = this.findProduct(this.parseItem(item).name)?.category;
      const key = ids.has(category) ? category : null;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    }
    return [...categories,{id:null,name:this.t(42)}].filter(category => groups.has(category.id))
      .map(category => '<section><h3 class="group">'+esc(category.name)+'</h3>'+this.shoppingRows(groups.get(category.id))+'</section>').join('');
  }
  categorySettings() {
    const categories = this.categories;
    if (!categories.length) return '';
    return '<h2>'+this.t(43)+'</h2>'+categories.map((category,index) => {
      const control = (action,label,disabled) => '<button class="btn" type="button" data-do="'+action+'" data-key="'+esc(category.id)+'" aria-label="'+esc(label+' '+category.name)+'"'+(disabled?' disabled':'')+'>'+icon(action === 'up'?'mdi:arrow-up':'mdi:arrow-down')+'</button>';
      return '<div class="row"><div class="body">'+esc(category.name)+'</div>'+control('up',this.t(44),index===0)+control('down',this.t(45),index===categories.length-1)+'</div>';
    }).join('');
  }
  moveCategory(key, offset) {
    const categoryOrder = this.categories.map(category => category.id);
    const from = categoryOrder.indexOf(key);
    const to = from+offset;
    if (from < 0 || to < 0 || to >= categoryOrder.length) return;
    [categoryOrder[from],categoryOrder[to]] = [categoryOrder[to],categoryOrder[from]];
    this.settings.categoryOrder = categoryOrder;
    this.persistSettings();
    this.renderView();
    const controls = [...this.main.querySelectorAll('button[data-key]')].filter(button => button.dataset.key === key && !button.disabled);
    (controls.find(button => button.dataset.do === (offset < 0 ? 'up' : 'down')) || controls[0])?.focus();
  }
  history(type, limit) {
    const records = array(this.data.history).filter(record => record.type === type).slice(-limit).reverse();
    return records.length ? records.map(record => '<article class="row"><div class="body"><h3>'+esc(this.products.find(p => p.id === record.product_id)?.name || record.product)+'</h3><small>'+esc([record.quantity && record.quantity+' \u00d7 '+(record.variant || ''),record.shop,record.date].filter(Boolean).join(' \u00b7 '))+'</small></div></article>').join('') : this.empty();
  }
  parseItem(item) {
    const summary=String(item.summary ?? '');
    const legacy=/^(.+?) - (\d+) x (.+?) -\s+(.*)$/.exec(summary);
    if(legacy) {
      const context=legacy[4].trim();
      const separator=context.indexOf(' - ');
      const emptyPriority=context.endsWith(' -');
      const emptyShop=context==='-' || context.startsWith('- ');
      if(separator>=0 || emptyPriority || emptyShop) {
        const shop=emptyShop?'':separator>=0?context.slice(0,separator):context.slice(0,-2);
        const priority=emptyShop?context.slice(1).trim():separator>=0?context.slice(separator+3):'';
        return {name:legacy[1],quantity:Number(legacy[2]),variant:legacy[3],shop,priority,format:'legacy'};
      }
    }
    const suffix=/\s+[×x]\s*(\d+)\s*$/i.exec(summary);
    const quantity=suffix ? Number(suffix[1]) : 0;
    return suffix&&Number.isSafeInteger(quantity)&&quantity>0&&summary.slice(0,suffix.index).trim()
      ? {name:summary.slice(0,suffix.index).trim(),quantity,format:'suffix'} : {name:summary};
  }
  shoppingRows(items) {
    return items.length ? items.map(item => {
      const info = this.parseItem(item);
      const product = this.findProduct(info.name);
      const detail = info.quantity ? [info.quantity+' \u00d7 '+info.variant,info.shop,info.priority].filter(Boolean).join(' \u00b7 ') : '';
      const actions = item.uid ? '<div class="actions">'+(item.status === 'completed' ? '' : this.button(this.t(7),'bought',item.uid,true)+this.button(this.t(15),'edit',item.uid))+this.button(this.t(16),'remove',item.uid)+'</div>' : '';
      return '<article class="row">'+this.art(product)+'<div class="body"><h3>'+esc(info.name)+'</h3><small>'+esc(detail)+'</small></div>'+actions+'</article>';
    }).join('') : this.empty();
  }
  options(values, selected) {
    return values.map(value => '<option value="'+esc(value.id)+'"'+(value.id === selected?' selected':'')+'>'+esc(value.name)+'</option>').join('');
  }
  select(name, label, values, selected) {
    return '<label>'+esc(label)+'<select name="'+name+'">'+this.options(values,selected)+'</select></label>';
  }
  renderPurchaseHistory() {
    const fromLegacy=array(this.data.history).filter(entry=>entry.type==='purchased').map(entry=>({
      name:this.products.find(product=>product.id===entry.product_id)?.name || entry.product,
      quantity:entry.quantity,variant:entry.variant,shop:entry.shop,date:entry.date,
    }));
    const fromStores=Object.values(this.storeLists?.purchases || {}).map(entry=>({...entry,shop:this.storeLists.stores[entry.store]?.name || entry.store_name || entry.store}));
    const rows=[...fromLegacy,...fromStores].sort((a,b)=>String(b.date||'').localeCompare(String(a.date||''))).slice(0,20);
    return '<section><h2>'+icon('mdi:history')+this.t(22)+'</h2>'+(rows.length?rows.map(entry=>{
      const parsed=Date.parse(entry.date);
      const when=Number.isFinite(parsed)?new Intl.DateTimeFormat(this.language,{dateStyle:'medium'}).format(parsed):'';
      const details=[entry.quantity?entry.quantity+' \u00d7 '+(entry.variant || ''):'',entry.shop,when].filter(Boolean).join(' \u00b7 ');
      return '<article class="row">'+icon('mdi:clock-outline')+'<div class="body"><h3>'+esc(entry.name)+'</h3><small>'+esc(details)+'</small></div></article>';
    }).join(''):this.empty())+'</section>';
  }
  purchaseCadence() {
    const observations=new Map();
    const records=[...array(this.data.history).filter(record=>record.type==='purchased'),...Object.values(this.storeLists?.purchases || {})];
    for(const record of records) {
      const name=record.name || record.product;
      const id=record.product_id || (record.name ? record.product : '') || this.findProduct(name)?.id;
      const product=this.products.find(item=>item.id===id) || this.findProduct(name);
      const date=typeof record.date==='string' ? record.date.slice(0,10):'';
      const day=Date.parse(date+'T00:00:00Z');
      if(!product || !Number.isFinite(day))continue;
      if(!observations.has(product.id))observations.set(product.id,{product,days:new Set()});
      observations.get(product.id).days.add(day);
    }
    const now=Date.now(), dayMs=86400000;
    return [...observations.values()].flatMap(({product,days})=>{
      const series=[...days].sort((a,b)=>a-b).slice(-7);
      if(series.length<3)return [];
      const gaps=series.slice(1).map((value,index)=>(value-series[index])/dayMs).sort((a,b)=>a-b);
      const centre=Math.floor(gaps.length/2);
      const interval=gaps.length%2?gaps[centre]:(gaps[centre-1]+gaps[centre])/2;
      const remaining=Math.ceil((series.at(-1)+interval*dayMs-now)/dayMs);
      return [{product,interval:Math.round(interval),remaining}];
    }).sort((a,b)=>a.remaining-b.remaining).slice(0,5);
  }
  renderPurchaseCadence() {
    const pl=this.language==='pl';
    const title=pl?'Typowy termin ponownego zakupu':'Typical time to buy again';
    const rows=this.purchaseCadence().map(({product,interval,remaining})=>{
      const frequency=pl?'Zwykle co '+interval+' dni':'Usually every '+interval+' days';
      const timing=remaining<=0?(pl?'Typowy termin ju\u017c min\u0105\u0142':'Typical date reached'):(pl?'Za oko\u0142o '+remaining+' dni':'In about '+remaining+' days');
      return '<article class="row">'+icon('mdi:calendar-clock-outline')+'<div class="body"><h3>'+esc(product.name)+'</h3><small>'+esc(frequency+' \u00b7 '+timing)+'</small></div>'+this.button(this.t(13),'add',product.id)+'</article>';
    }).join('');
    return '<section><h2>'+icon('mdi:chart-timeline-variant')+esc(title)+'</h2>'+(rows || '<p class="empty">'+(pl?'Potrzeba zakup\u00f3w z co najmniej trzech r\u00f3\u017cnych dni.':'Purchases on at least three different days are needed.')+'</p>')+'</section>';
  }
  get layoutCopy() {
    return this.language==='pl' ? {
      welcome:'Twoje zakupy i zapasy', scan:'Skanuj kod', stock:'Sprawd\u017a zapasy', positioning:'Sekcje na ekranie startowym',
      visible:'Poka\u017c', preferences:'Domy\u015blna lista zakup\u00f3w', today:'Do kupienia', finished:'Kupione',
      shopping:'Wybierz list\u0119 sklepu lub otw\u00f3rz wsp\u00f3ln\u0105 list\u0119.', products:'Wyszukaj produkt albo zeskanuj kod opakowania.',
      stores:'Zarz\u0105dzaj sklepami i wybierz domy\u015bln\u0105 list\u0119.', smart:'Sprawd\u017a histori\u0119 i najcz\u0119\u015bciej wybierane produkty.',
      inventory:'Sprawd\u017a zapasy i potwierd\u017a potrzebne uzupe\u0142nienia.', settings:'Dostosuj wygl\u0105d i ekran startowy.',
    } : {
      welcome:'Your shopping and stock', scan:'Scan barcode', stock:'Check stock', positioning:'Home screen sections',
      visible:'Show', preferences:'Default shopping list', today:'To buy', finished:'Bought',
      shopping:'Choose a store list or open the shared list.', products:'Search for a product or scan a package barcode.',
      stores:'Manage stores and choose the default list.', smart:'Review purchase history and frequently bought products.',
      inventory:'Check stock and confirm what you want to restock.', settings:'Adjust appearance and the home screen.',
    };
  }
  get homeSections() {
    const defaults=['suggestions','recent','frequent','added'];
    const ordered=[...new Set([...array(this.settings.homeOrder).filter(key=>defaults.includes(key)),...defaults])];
    return ordered;
  }
  homeSectionTitle(key) {
    return this.t({suggestions:8,recent:39,frequent:9,added:10}[key]);
  }
  renderHomeSections() {
    const hidden=array(this.settings.homeHidden);
    const contents={
      suggestions:()=>this.suggestions.length ? this.productGrid(this.suggestions.slice(0,4),(_,learning)=>this.t(learning?.records>1?40:41)) : '<p class="empty">'+this.t(46)+'</p>',
      recent:()=>this.productGrid(this.recentlyBought.slice(0,4)),
      frequent:()=>this.productGrid(this.favorites.slice(0,4),(_,learning)=>this.t(50)+' '+learning.records),
      added:()=>this.history('added',4),
    };
    const icons={suggestions:'mdi:lightbulb-on-outline',recent:'mdi:history',frequent:'mdi:chart-bar',added:'mdi:basket-plus-outline'};
    return this.homeSections.filter(key=>!hidden.includes(key)).map(key=>'<section class="home-section" data-section="'+key+'"><h2>'+icon(icons[key])+esc(this.homeSectionTitle(key))+'</h2>'+contents[key]()+'</section>').join('');
  }
  homeLayoutSettings() {
    const copy=this.layoutCopy;
    const hidden=array(this.settings.homeHidden);
    const order=this.homeSections;
    const controls=order.map((key,index)=>{
      const title=this.homeSectionTitle(key);
      const button=(action,label,disabled)=>'<button type="button" class="btn icon-control" data-home="'+action+'" data-key="'+key+'" aria-label="'+esc(label+' '+title)+'"'+(disabled?' disabled':'')+'>'+icon(action==='up'?'mdi:arrow-up':'mdi:arrow-down')+'</button>';
      return '<div class="row layout-option"><label class="body"><input type="checkbox" data-home="visible" data-key="'+key+'" aria-label="'+esc(copy.visible+' '+title)+'"'+(!hidden.includes(key)?' checked':'')+'> '+esc(title)+'</label>'+button('up',this.t(44),index===0)+button('down',this.t(45),index===order.length-1)+'</div>';
    }).join('');
    return '<section id="home-layout-settings"><h2>'+icon('mdi:view-dashboard-outline')+esc(copy.positioning)+'</h2>'+controls+'</section>';
  }
  updateHomeLayout(action,key,checked) {
    if(!this.homeSections.includes(key))return;
    if(action==='visible') {
      const hidden=new Set(array(this.settings.homeHidden));
      if(checked)hidden.delete(key);else hidden.add(key);
      this.settings.homeHidden=[...hidden];
      this.persistSettings();return;
    }
    const order=this.homeSections;
    const from=order.indexOf(key), to=from+(action==='up'?-1:1);
    if(to<0||to>=order.length)return;
    [order[from],order[to]]=[order[to],order[from]];
        this.settings.homeOrder=order;
    this.persistSettings();
    this.renderView();
    const controls=[...this.main.querySelectorAll('button[data-home]')].filter(button=>button.dataset.key===key&&!button.disabled);
    (controls.find(button=>button.dataset.home===action)||controls[0])?.focus();
  }
  renderHomeOverview(title) {
    const t = (pl,en) => this.learnText(pl,en);
    const stores = Object.entries(this.storeLists?.stores || {});
    const counts = stores.map(([id, store]) => ({id, name: store.name, count: Object.values(store.items).filter(item => !item.bought).length}));
    const total = this.pending.length + counts.reduce((sum, store) => sum + store.count, 0);
    const name = this._hass?.user?.name;
    const greeting = name ? t('Witaj, ', 'Hello, ') + name + '!' : t('Witaj!', 'Welcome!');
    const unit = n => this.language !== 'pl' ? (n===1?'item':'items') : n===1?'produkt':n%10>=2&&n%10<=4&&!(n%100>=12&&n%100<=14)?'produkty':'produktów';
    const tile = (label,detail,glyph,action,key='') => '<button type="button" class="sm-tile" data-do="'+action+'" data-key="'+esc(key)+'"><span class="sm-tile-icon">'+icon(glyph)+'</span><strong>'+esc(label)+'</strong>'+(detail?'<small>'+esc(detail)+'</small>':'')+'</button>';
    return '<div class="sm-home"><section class="hero sm-hero"><div class="sm-hero-copy"><h1>'+esc(greeting)+'</h1><p>'+t('Zaplanuj zakupy i miej listę pod ręką.','Plan your shopping and keep your list close.')+'</p>'+
      '<div class="sm-mobile-count">'+icon('mdi:cart-outline')+'<strong>'+total+' '+esc(unit(total))+'</strong></div>'+
      this.button(t('Zobacz listę →','View list →'),'open-shop','',true)+'</div></section>'+
      '<section class="sm-panel sm-summary"><h2>'+t('Podsumowanie zakupów','Shopping summary')+'</h2>'+
      tile(this.t(6),total+' '+unit(total),'mdi:cart-outline','open-shop')+
      tile(t('Sklepy z zakupami','Stores with items'),String(counts.filter(store=>store.count).length),'mdi:storefront-outline','navigate','stores')+'</section>'+
      '<section class="sm-panel sm-stores"><h2>'+t('Twoje sklepy','Your stores')+'</h2><div class="sm-tiles">'+
      counts.map(({id,name,count})=>tile(name,count+' '+unit(count),'mdi:store-outline','open-shop',id)).join('')+
      tile(t('Lista wspólna','Shared list'),this.pending.length+' '+unit(this.pending.length),'mdi:cart-outline','open-shop','shared')+'</div></section>'+
      '<section class="sm-panel sm-actions"><h2>'+t('Szybkie akcje','Quick actions')+'</h2><div class="sm-tiles">'+
      tile(t('Katalog','Catalogue'),'','mdi:magnify','find-product')+tile(t('Skaner','Scanner'),'','mdi:barcode-scan','go-scanner')+
      tile(t('Spiżarnia','Pantry'),'','mdi:fridge-outline','navigate','inventory')+tile(t('Przepisy','Recipes'),'','mdi:chef-hat','navigate','recipes')+'</div></section>'+
      '<section class="sm-panel sm-academy"><h2>'+t('Poznaj ShopMate','Get to know ShopMate')+'</h2><p>'+t('Zobacz, jak dodać produkt i zrobić pierwsze zakupy.','Learn how to add a product and start shopping.')+'</p>'+
      this.button(t('Otwórz Akademię','Open Academy'),'open-academy','',true)+'</section>'+
      '<div class="sm-home-activity">'+this.renderHomeSections()+'</div></div>';
  }
  renderRecipesPanel() {
    const host=this.main.querySelector('#recipes-panel');
    if(!host || !this._hass?.callWS)return;
    const recipesModule=new URL('recipes-ui.js?v=3',import.meta.url).href;
    void import(recipesModule).then(async ({mountRecipes})=>{
      await this.loadStoreLists();
      if(!host.isConnected)return;
      await mountRecipes(host,{callWS:message=>this.callRecipeWS(message),language:this.language,
        stores:this.storeLists?.stores || {},products:this.products,encodeImage:file=>this.encodeWalletImage(file),
        refreshInventory:()=>this.loadInventory(),refreshStores:()=>this.loadStoreLists()});
    }).catch(()=>{if(host.isConnected)host.textContent=this.t(29);});
  }
  get walletText() {
    return this.language==='pl' ? {
      title:'Portfel', add:'Dodaj kart\u0119', name:'Nazwa karty', store:'Sklep', number:'Numer karty', code:'Dane kodu', logo:'Logo lub zdj\u0119cie',
      search:'Szukaj kart', sort:'Kolejno\u015b\u0107', favorites:'Ulubione najpierw', names:'Wed\u0142ug nazwy', stores:'Wed\u0142ug sklepu',
      show:'Poka\u017c kod przy kasie', star:'Ulubiona', empty:'Nie masz jeszcze kart.', invalid:'Sprawd\u017a dane karty i format kodu.',
      saved:'Zapisano kart\u0119.', failed:'Nie uda\u0142o si\u0119 odczyta\u0107 portfela.', undo:'Cofnij', close:'Zamknij', scanHelp:'Skanowanie Code 128 zale\u017cy od przegl\u0105darki. Kod mo\u017cna wpisa\u0107 r\u0119cznie.',
    } : {
      title:'Wallet', add:'Add loyalty card', name:'Card name', store:'Store', number:'Card number', code:'Barcode data', logo:'Logo or photo',
      search:'Search cards', sort:'Sort by', favorites:'Favorites first', names:'Name', stores:'Store',
      show:'Show code at checkout', star:'Favorite', empty:'No loyalty cards yet.', invalid:'Check the card details and barcode format.',
      saved:'Card saved.', failed:'Could not read your wallet.', undo:'Undo', close:'Close', scanHelp:'Code 128 scanning depends on your browser. You can enter the code manually.',
    };
  }
  async loadWallet() {
    const identity=this._hass?.user?.id;
    if(!identity || this.walletLoading===identity)return;
    this.walletLoading=identity;
    try {
      const cards=await this._hass.callWS({type:'shopmate/loyalty/get'});
      if(this._hass?.user?.id===identity){this.walletCards=cards;this.renderWalletCards();}
    } catch { if(this._hass?.user?.id===identity){this.walletMessage=this.walletText.failed;this.renderWalletCards();} }
    finally{if(this.walletLoading===identity)this.walletLoading=null;}
  }
  async walletChange(action,data) {
    if(this.walletSaving)return false;
    const identity=this._hass?.user?.id;
    if(!identity)return false;
    this.walletSaving=true;
    try {
      const cards=await this._hass.callWS({type:'shopmate/loyalty/change',action,data});
      if(this._hass?.user?.id!==identity)return false;
      this.walletCards=cards;this.walletMessage=this.walletText.saved;this.renderWalletCards();return true;
    } catch { if(this._hass?.user?.id===identity){this.walletMessage=this.walletText.invalid;this.renderWalletCards();}return false; }
    finally{this.walletSaving=false;}
  }
  walletLogo(value) {
    if(!value || !/^[A-Za-z0-9+/=]+$/.test(value))return '';
    return 'data:image/'+(value.startsWith('iVBOR')?'png':'jpeg')+';base64,'+value;
  }
  renderWallet() {
    const host=this.main.querySelector('#wallet');
    if(!host)return;
    const t=this.walletText;
    host.innerHTML='<div class="filters"><input type="search" id="wallet-search" placeholder="'+t.search+'" aria-label="'+t.search+'" value="'+esc(this.walletQuery||'')+'"><label>'+t.sort+' <select id="wallet-sort">'+this.options([{id:'favorite',name:t.favorites},{id:'name',name:t.names},{id:'store',name:t.stores}],this.walletSort || 'favorite')+'</select></label><button type="button" class="btn primary" data-wallet="add">'+icon('mdi:card-plus-outline')+t.add+'</button><button type="button" class="btn" data-wallet="add-qr">'+icon('mdi:qrcode')+this.learnText('Dodaj kartę QR','Add QR card')+'</button></div><p role="status" class="notice" id="wallet-status"></p><div id="wallet-cards" class="grid"></div>';
    host.querySelector('#wallet-search').addEventListener('input',event=>{this.walletQuery=event.target.value;this.renderWalletCards();});
    host.querySelector('#wallet-sort').addEventListener('change',event=>{this.walletSort=event.target.value;this.renderWalletCards();});
    host.addEventListener('click',async event=>{
      const button=event.target.closest('button[data-wallet]');if(!button)return;
      const {wallet:action,key}=button.dataset;
      if(action==='add')this.openWalletForm();
      if(action==='add-qr')this.openWalletForm('', 'qrcode');
      if(action==='edit')this.openWalletForm(key);
      if(action==='show')this.showWalletCode(key);
      if(action==='favorite')await this.walletChange(action,{id:key});
      if(action==='restore' && await this.walletChange(action,{id:key})){this.walletRemoved='';this.renderWalletCards();}
      if(action==='remove'){const card=this.walletCards?.[key];if(card)this.openForm(this.t(16),'<p>'+esc(card.name)+'</p>',{action:'wallet-remove',key},this.t(16));}
    });
    this.renderWalletCards();void this.loadWallet();
  }
  renderWalletCards() {
    const host=this.main.querySelector('#wallet');if(!host)return;
    const t=this.walletText;
    const status=host.querySelector('#wallet-status');status.textContent=this.walletMessage||'';
    if(this.walletRemoved){const undo=document.createElement('button');undo.type='button';undo.className='btn';undo.dataset.wallet='restore';undo.dataset.key=this.walletRemoved;undo.textContent=t.undo;status.append(undo);}
    const q=normalize(this.walletQuery).trim();
    const sort=this.walletSort||'favorite';
    const records=Object.entries(this.walletCards||{}).filter(([,card])=>normalize([card.name,card.store,card.number,card.owner,card.description,WALLET_FORMATS[walletFormat(card.format,card.code)]].join(' ')).includes(q));
    records.sort(([,a],[,b])=>(sort==='favorite'?Number(b.favorite)-Number(a.favorite):0)||(sort==='store'?a.store.localeCompare(b.store,this.language):0)||a.name.localeCompare(b.name,this.language));
    const control=(action,key,title,glyph,extra='')=>'<button type="button" class="btn" data-wallet="'+action+'" data-key="'+esc(key)+'" '+extra+'>'+icon(glyph)+esc(title)+'</button>';
    host.querySelector('#wallet-cards').innerHTML=records.length?records.map(([key,card])=>{
      const logo=this.walletLogo(card.logo);
      return '<article class="tile wallet-card"><div class="wallet-art">'+(logo?'<img alt="" src="'+logo+'">':icon('mdi:card-account-details-outline'))+'</div><div class="body"><h3>'+esc(card.name)+'</h3><small>'+esc([card.store,WALLET_FORMATS[walletFormat(card.format,card.code)],card.owner].filter(Boolean).join(' · '))+(card.number?' \u00b7 \u2022\u2022\u2022\u2022 '+esc(card.number.slice(-4)):'')+'</small>'+control('show',key,t.show,'mdi:barcode')+'<div class="actions">'+control('favorite',key,t.star,card.favorite?'mdi:star':'mdi:star-outline','aria-pressed="'+card.favorite+'"')+control('edit',key,this.t(15),'mdi:pencil-outline')+control('remove',key,this.t(16),'mdi:trash-can-outline')+'</div></div></article>';
    }).join(''):'<p class="empty">'+t.empty+'</p>';
  }
  openWalletForm(key='', initialFormat='auto') {
    const card=this.walletCards?.[key] || {};
    const t=this.walletText;
    const stores=[...new Set([...Object.values(this.storeLists?.stores||{}).map(store=>store.name),...array(this.data.shops).map(store=>store.name)].filter(Boolean))];
    const input=(name,label,limit,required=false)=>'<label>'+esc(label)+'<input name="'+name+'" maxlength="'+limit+'"'+(required?' required':'')+' value="'+esc(card[name])+'"></label>';
    const optional=this.learnText('opcjonalnie','optional');
    const format=this.learnText('Rodzaj kodu','Code format');
    const choices=[{id:'auto',name:this.learnText('Wykryj automatycznie','Detect automatically')},...Object.entries(WALLET_FORMATS).map(([id,label])=>({id,name:label}))];
    const fields='<div class="wallet-form-fields">'+input('name',t.name,100,true)+
      '<label>'+t.store+'<input name="store" maxlength="100" list="wallet-stores" value="'+esc(card.store)+'"><datalist id="wallet-stores">'+stores.map(name=>'<option value="'+esc(name)+'"></option>').join('')+'</datalist></label>'+
      input('owner',this.learnText('Właściciel','Cardholder')+' ('+optional+')',100)+input('number',t.number+' ('+optional+')',80)+
      this.select('format',format,choices,card.format?walletFormat(card.format,card.code):initialFormat)+
      '<label>'+t.code+'<textarea name="code" maxlength="512" rows="3">'+esc(card.code)+'</textarea></label></div>'+
      '<div id="wallet-scan"></div><small>'+this.learnText('Możesz zeskanować kod, odczytać go ze zdjęcia lub wpisać ręcznie. Przy ręcznym wpisie QR lub kodu liniowego wybierz jego typ.','Scan a code, read it from a photo or enter it manually. Choose the format when entering a QR or barcode manually.')+'</small>'+
      '<label>'+t.logo+'<input name="logoFile" type="file" accept="image/*"></label>'+
      '<label>'+this.learnText('Opis','Description')+' ('+optional+')<textarea name="description" maxlength="500" rows="2">'+esc(card.description)+'</textarea></label>';
    const title=initialFormat==='qrcode'?this.learnText('Dodaj kartę QR','Add QR card'):t.add;
    this.openForm(card.name||title,fields,{action:'wallet-save',key,card},this.t(14));
    this.dialog.removeAttribute('aria-label');
    this.dialog.classList.add('wallet-editor');
    const feedback=this.dialog.querySelector('#form-status');
    this.wireEANScanner(this.dialog,this.dialog.querySelector('#wallet-scan'),feedback,{
      decode:decodeWalletCode,
      onCode:(code,kind)=>{
        const form=this.dialog.querySelector('form');
        if(!form)return;
        form.elements.code.value=code;
        form.elements.format.value=kind;
        feedback.textContent=this.learnText('Odczytano: ','Read: ')+WALLET_FORMATS[kind];
      }
    });
  }
  async encodeWalletImage(file) {
    if(file.size>10*1024*1024)throw Error('Logo too large');
    const bitmap=await createImageBitmap(file);
    try {
      const size=Math.min(1,224/Math.max(bitmap.width,bitmap.height));
      const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(bitmap.width*size));canvas.height=Math.max(1,Math.round(bitmap.height*size));
      const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      return canvas.toDataURL('image/jpeg',.76).split(',')[1];
    } finally{bitmap.close();}
  }
  async submitWallet(action,fields) {
    if (this.walletSubmitting) return;
    this.walletSubmitting=true;
    const {key,card}=this.formAction;
    const status=this.dialog.querySelector('#form-status');
    const submit=this.dialog.querySelector('button[type="submit"]');
    submit.disabled=true;
    try {
      let ok;
      if (action==='wallet-remove') ok=await this.walletChange('remove',{id:key});
      else {
        const number=fields.get('number');
        const code=fields.get('code') || number;
        const format=walletFormat(fields.get('format'),code);
        if(!format) throw Error('Choose the format');
        await drawWalletCode(document.createElement('canvas'),format,code);
        const file=fields.get('logoFile');
        const logo=file?.size?await this.encodeWalletImage(file):card.logo||'';
        ok=await this.walletChange('save',{
          id:key,name:fields.get('name'),store:fields.get('store'),owner:fields.get('owner'),
          description:fields.get('description'),number,code,format,logo,favorite:card.favorite||false
        });
      }
      if(ok) {
        if(action==='wallet-remove')this.walletRemoved=key;
        this.dialog.close();
        this.renderWalletCards();
      } else status.textContent=this.walletText.invalid;
    } catch {
      status.textContent=this.learnText('Sprawdź format i wartość kodu lub wybierz mniejsze zdjęcie.','Check the code format and value or choose a smaller photo.');
    } finally {
      this.walletSubmitting=false;
      submit.disabled=false;
    }
  }
  async showWalletCode(key) {
    const card=this.walletCards?.[key];
    if(!card || this.dialog.open)return;
    const canvas=document.createElement('canvas');
    const kind=walletFormat(card.format,card.code);
    canvas.setAttribute('role','img');
    canvas.setAttribute('aria-label',WALLET_FORMATS[kind] || this.walletText.code);
    this.dialog.classList.add('wallet-checkout');
    this.dialog.innerHTML='<h2>'+esc(card.name)+'</h2><div class="wallet-code"></div><p class="wallet-number">'+esc(card.number)+'</p><p class="wallet-render-status" role="status"></p><div class="actions">'+this.button(this.walletText.close,'cancel')+'</div>';
    const host=this.dialog.querySelector('.wallet-code');
    const status=this.dialog.querySelector('.wallet-render-status');
    this.dialog.setAttribute('aria-label',this.walletText.show);
    this.dialog.removeAttribute('aria-labelledby');
    this.dialog.showModal();
    try {
      await drawWalletCode(canvas,kind,card.code);
      if(host.isConnected && this.dialog.open)host.append(canvas);
    } catch {
      if(status.isConnected)status.textContent=this.learnText('Nie udało się wyświetlić kodu. Sprawdź typ i wartość karty.','Could not display the code. Check the card format and value.');
    }
  }
  get invText() {
    return this.language === 'pl' ? {
      title:'Zapasy', all:'Wszystkie miejsca', fridge:'Lod\u00f3wka', freezer:'Zamra\u017carka', pantry:'Spi\u017carnia',
      place:'Lokalizacja', newPlace:'Nazwa lokalizacji', addPlace:'Dodaj lokalizacj\u0119', add:'Dodaj zapas',
      source:'Produkt z katalogu lub historii', manual:'Wpisz r\u0119cznie', unit:'Jednostka', expiry:'Data wa\u017cno\u015bci',
      minimum:'Minimalny zapas', low:'Do uzupe\u0142nienia', pending:'Ju\u017c na listach', suggest:'Zaproponuj zakup',
      uncovered:'Brakuje', added:'Dodano', saved:'Zapisano', error:'Nie uda\u0142o si\u0119 zapisa\u0107. Sprawd\u017a ilo\u015b\u0107 lub od\u015bwie\u017c stan.',
      empty:'Brak zapas\u00f3w w tej lokalizacji', undo:'Cofnij', pcs:'szt.', packs:'opak.',
      unavailable:'Nie uda\u0142o si\u0119 odczyta\u0107 magazynu.', confirm:'Dodaj do zakup\u00f3w',
      unsupported:'Ilo\u015b\u0107 na li\u015bcie wymaga sprawdzenia, poniewa\u017c ma inn\u0105 jednostk\u0119.',
    } : {
      title:'Inventory', all:'All locations', fridge:'Fridge', freezer:'Freezer', pantry:'Pantry',
      place:'Location', newPlace:'Location name', addPlace:'Add a location', add:'Add stock',
      source:'Product from catalogue or history', manual:'Enter manually', unit:'Unit', expiry:'Expiry date',
      minimum:'Minimum stock', low:'Restock suggestions', pending:'Already on lists', suggest:'Suggest purchase',
      uncovered:'Short by', added:'Added', saved:'Saved', error:'Could not save. Check the quantity or refresh stock.',
      empty:'No stock at this location', undo:'Undo', pcs:'pcs', packs:'packs',
      unavailable:'Could not load inventory.', confirm:'Add to shopping list',
      unsupported:'Check the amount on the list because it uses another unit.',
    };
  }
  async loadInventory() {
    if (!this._hass?.callWS || this.loadingInventory || this.writingInventory) return;
    this.loadingInventory=true;
    try {
      const state=await this._hass.callWS({type:'shopmate/inventory/get'});
      if (!this.inventory || state.revision>this.inventory.revision || this.inventoryFailed) {
        this.inventory=state; this.inventoryFailed=false; this.renderInventoryItems();
      }
    } catch { this.inventoryFailed=true; this.renderInventoryItems(); }
    finally { this.loadingInventory=false; }
    if (this.inventorySyncPending) {
      this.inventorySyncPending = false;
      void this.loadInventory();
    }
  }
  async updateInventory(action,data) {
    if(this.writingInventory) return false;
    this.writingInventory=true;
    try {
      const response=await this._hass.callWS({type:'shopmate/inventory/update',action,data});
      this.inventory=response.data; this.inventoryNotice=this.invText.saved;
      this.notifyRelatedChange('inventory');
      this.renderInventoryItems(); return true;
    } catch {
      this.inventoryNotice=this.invText.error; this.renderInventoryItems(); return false;
    } finally { this.writingInventory=false; void this.loadInventory(); }
  }
  inventoryOptions(selected='') {
    return this.options(Object.entries(this.inventory?.locations || {}).map(([id,location])=>({id,name:location.name || this.invText[id]})),selected);
  }
  inventoryAmount(name,label,value='',required=false) {
    return '<label>'+esc(label)+'<input name="'+name+'" type="number" min="0" max="1000000" step=".001" value="'+esc(value)+'"'+(required?' required':'')+'></label>';
  }
  inventorySources() {
    const sources=new Map();
    for(const product of this.products) sources.set(product.id,{id:product.id,name:product.name,image:''});
    for(const record of [...array(this.data.history).filter(entry=>entry.type==='purchased'),...Object.values(this.storeLists?.purchases || {})]) {
      const name=record.name || record.product;
      if(!name) continue;
      const known=this.findProduct(name);
      const id=record.product_id || known?.id || (record.name ? record.product : '') || 'history:'+normalize(name);
      if(!sources.has(id)) sources.set(id,{id,name,image:''});
    }
    for(const product of array(this.inventoryPackages)) sources.set('ean:'+product.ean,{id:'ean:'+product.ean,name:product.names?.[this.language] || product.name,image:product.image || ''});
    return [...sources.values()].sort((a,b)=>a.name.localeCompare(b.name,this.language));
  }
  openInventoryForm(item=null,key='',source=null) {
    if(!this.inventory) return;
    const t=this.invText;
    const locations=this.inventoryOptions(item?.location || this.inventoryFilter || 'pantry');
    const units=['pcs','ml','l','g','kg','packs'].map(id=>({id,name:t[id] || id}));
    const sources=this.inventorySources();
    const sourceField=!item && !source ? this.select('source',t.source,[{id:'',name:t.manual},...sources], '') : '';
    const name=item || source ? '' : this.field('name',35,'');
    const fields=sourceField+name+'<label>'+t.place+'<select name="location" required>'+locations+'</select></label>'+
      this.inventoryAmount('quantity',this.t(18),item?.quantity ?? 1,true)+this.select('unit',t.unit,units,item?.unit || 'pcs')+
      '<label>'+t.expiry+'<input name="expiry" type="date" value="'+esc(item?.expiry || '')+'"></label>'+
      this.inventoryAmount('minimum',t.minimum,item?.minimum ?? '');
    this.openForm(item?.name || source?.name || t.add,fields,{action:item?'inv-edit':'inv-add',item,key,source,sources},this.t(14));
  }
  pendingInventory(item) {
    const names=new Set([normalize(item.name),...this.products.filter(p=>p.id===item.product).flatMap(p=>[p.name,p.original_name,...array(p.aliases)].map(normalize))]);
    const candidate=(id,name)=>Boolean(id && id===item.product) || names.has(normalize(name));
    const rows=[];
    for(const entry of this.pending) { const p=this.parseItem(entry); if(candidate('',p.name))rows.push({quantity:p.quantity,variant:p.variant}); }
    for(const store of Object.values(this.storeLists?.stores || {})) for(const p of Object.values(store.items)) if(!p.bought && candidate(p.product,p.name))rows.push(p);
    let total=0, unknown=false;
    const factors={ml:1,l:1000,g:1,kg:1000};
    const family={ml:'volume',l:'volume',g:'mass',kg:'mass'};
    for(const row of rows) {
      const n=Number(row.quantity), variant=String(row.variant || '');
      if(!n) { unknown=true; continue; }
      const unitText=normalize(variant).trim().replace(/\s+(?:e|\u212e)$/,'')
        .replace(/\b(?:litres?|liters?|litr(?:y|ow|a)?)\b/g,'l')
        .replace(/\b(?:sztuk(?:a|i)?|eggs?|pieces?)\b/g,'pcs');
      if(item.unit==='packs' || (item.unit==='pcs' && (!unitText || /^(?:szt\.?|pcs)$/.test(unitText)))) { total+=n; continue; }
      const match=unitText.match(/^(\d+(?:[.,]\d+)?)\s*(ml|l|g|kg|pcs|szt\.?)\s*$/);
      const size=match ? Number(match[1].replace(',','.')) : 0;
      if(item.unit==='pcs' && match && ['pcs','szt','szt.'].includes(match[2])) total+=n*size;
      else if(match && family[item.unit] && family[item.unit]===family[match[2]]) total+=n*size*factors[match[2]]/factors[item.unit];
      else unknown=true;
    }
    return {total,unknown};
  }
  restockProposals() {
    const groups=new Map();
    for(const [id,item] of Object.entries(this.inventory?.items || {})) {
      const key=item.product+'|'+item.unit;
      const group=groups.get(key) || {id,item,quantity:0,minimum:0};
      group.quantity+=item.quantity; group.minimum=Math.max(group.minimum,item.minimum || 0); groups.set(key,group);
    }
    return [...groups.values()].map(group=>{
      const queued=this.pendingInventory(group.item);
      return {...group,queued,shortage:Math.round((group.minimum-group.quantity-queued.total)*1000)/1000};
    }).filter(group=>group.shortage>0);
  }
  renderInventoryPanel() {
    const host=this.main.querySelector('#inventory-panel');
    if(!host) return;
    const t=this.invText;
    host.innerHTML='<div class="actions"><button type="button" class="btn primary" data-inv="add">'+t.add+'</button></div><form id="inv-location-form" class="filters"><input name="locationName" required maxlength="80" aria-label="'+t.newPlace+'" placeholder="'+t.newPlace+'"><button class="btn">'+t.addPlace+'</button></form><div id="inv-status" role="status" class="notice"></div><div id="inv-content"></div>';
    host.addEventListener('submit',async event=>{
      event.preventDefault(); event.stopPropagation();
      const input=event.target.elements.locationName;
      if(await this.updateInventory('location_add',{name:input.value}))input.value='';
    });
    host.addEventListener('click',async event=>{
      const button=event.target.closest('button[data-inv]');
      if(!button) return;
      const {inv:action,key}=button.dataset;
      if(action==='filter') { this.inventoryFilter=key; this.renderInventoryItems(); return; }
      if(action==='add') { this.openInventoryForm(); return; }
      if(action==='undo' && this.inventoryRemoved) { const item=this.inventoryRemoved; this.inventoryRemoved=null; await this.updateInventory('restore',{item}); return; }
      const item=this.inventory?.items[key];
      if(!item)return;
      if(action==='edit') this.openInventoryForm(item,key);
      if(action==='plus' || action==='minus') await this.updateInventory('adjust',{item:key,delta:action==='plus'?1:-Math.min(1,item.quantity)});
      if(action==='remove') this.openForm(this.t(16),'<p>'+esc(item.name)+'</p>',{action:'inv-remove',item,key},this.t(16));
      if(action==='restock') {
        const entry=this.restockProposals().find(proposal=>proposal.id===key);
        if(!entry)return;
        const controls='<p>'+esc(t.uncovered+' '+entry.shortage+' '+(t[item.unit]||item.unit))+'</p>'+
          (entry.queued.unknown?'<p>'+esc(t.unsupported)+'</p>':'')+
          this.quantity(['pcs','packs'].includes(item.unit)?Math.ceil(entry.shortage):1)+
          '<label>'+this.t(19)+'<input name="variant" value="'+esc(['pcs','packs'].includes(item.unit)?'':entry.shortage+' '+item.unit)+'"></label>'+
          '<label>'+this.storeCopy.title+'<select name="list">'+this.storeOptions(this.storeCopy.legacy,this.storeLists?.default)+'</select></label>';
        this.openForm(item.name,controls,{action:'inv-restock',item,key},t.confirm);
      }
    });
    this.renderInventoryItems();
    void this.loadInventory();
    void this._hass?.callWS({type:'shopmate/catalogue/list'}).then(packages=>{this.inventoryPackages=packages;}).catch(()=>{});
  }
  renderInventoryItems() {
    const target=this.main.querySelector('#inv-content');
    if(!target)return;
    const t=this.invText;
    const status=this.main.querySelector('#inv-status');
    status.textContent=this.inventoryNotice || (this.inventoryFailed?t.unavailable:'');
    if(this.inventoryRemoved) {
      const undo=document.createElement('button'); undo.type='button'; undo.className='btn'; undo.dataset.inv='undo'; undo.textContent=t.undo; status.append(undo);
    }
    if(!this.inventory) return;
    const control=(action,key,label,disabled=false)=>'<button type="button" class="btn" data-inv="'+action+'" data-key="'+esc(key)+'"'+(disabled?' disabled':'')+'>'+esc(label)+'</button>';
    const items=Object.entries(this.inventory.items);
    const locs=Object.entries(this.inventory.locations);
    const filters=[['',{name:t.all}],...locs].map(([id,location])=>'<button type="button" class="btn inv-place" data-inv="filter" data-key="'+esc(id)+'" aria-pressed="'+String((this.inventoryFilter || '')===id)+'">'+icon({'':'mdi:home-outline',fridge:'mdi:fridge-outline',freezer:'mdi:snowflake',pantry:'mdi:cupboard-outline'}[id] || 'mdi:warehouse')+'<strong>'+esc(location.name || t[id])+'</strong><small>'+items.filter(([,item])=>!id || item.location===id).length+'</small></button>').join('');
    const proposals=this.restockProposals();
    const restock=proposals.length?'<h2>'+t.low+'</h2>'+proposals.map(({id,item,shortage,queued})=>'<article class="row"><div class="body"><h3>'+esc(item.name)+'</h3><small>'+esc(t.uncovered+' '+shortage+' '+(t[item.unit]||item.unit)+(queued.total?' \u00b7 '+t.pending+' '+queued.total:''))+'</small></div>'+control('restock',id,t.suggest)+'</article>').join(''):'';
    const contents=locs.filter(([id])=>!this.inventoryFilter || this.inventoryFilter===id).map(([id,location])=>{
      const stock=items.filter(([,item])=>item.location===id).map(([key,item])=>{
        const photo=this.cardPhotos && item.image ? '<img alt="" data-stock-image="'+esc(item.image)+'">':'';
        return '<article class="row"><div class="art">'+icon('mdi:package-variant-closed')+photo+'</div><div class="body"><h3>'+esc(item.name)+'</h3><small>'+esc(item.quantity+' '+(t[item.unit]||item.unit)+(item.expiry?' \u00b7 '+t.expiry+' '+item.expiry:'')+' \u00b7 '+t.added+' '+item.added.slice(0,10))+'</small></div><div class="actions">'+control('minus',key,'\u2212',item.quantity<=0)+control('plus',key,'+')+control('edit',key,this.t(15))+control('remove',key,this.t(16))+'</div></article>';
      }).join('');
      return '<h2>'+esc(location.name || t[id])+'</h2>'+(stock || '<p class="empty">'+t.empty+'</p>');
    }).join('');
    target.innerHTML='<div class="grid">'+filters+'</div>'+restock+contents;
    this.packageImages ||= new Map();
    for(const photo of target.querySelectorAll('[data-stock-image]')) {
      const key=photo.dataset.stockImage;
      if(!this.packageImages.has(key)) {
        if(this.packageImages.size>=32)this.packageImages.delete(this.packageImages.keys().next().value);
        this.packageImages.set(key,this._hass.callWS({type:'shopmate/catalogue/image',name:key}).catch(error=>{this.packageImages.delete(key);throw error;}));
      }
      void this.packageImages.get(key).then(({mime,base64})=>{if(['image/jpeg','image/png','image/webp'].includes(mime))photo.src='data:'+mime+';base64,'+base64;}).catch(()=>photo.remove());
    }
  }
  async submitInventory(action,fields) {
    const {item,key,source,sources}=this.formAction;
    if(action==='inv-restock') {
      const current=this.restockProposals().find(proposal=>proposal.id===key);
      if(!current) { this.dialog.querySelector('#form-status').textContent=this.invText.error; return; }
      const store=fields.get('list'), variant=fields.get('variant').trim(), quantity=Number(fields.get('quantity'));
      if(store) {
        if(await this.updateStoreList('item_add',{store,name:item.name,product:item.product,variant,quantity,category:this.findProduct(item.name)?.category || ''})) this.dialog.close();
        this.renderInventoryItems();
      } else { await this.save('shopmate','add_to_list',{product_name:item.name.replaceAll(' - ',' \u2013 '),variant,quantity,...shoppingMergeOptions(item.name)}); this.renderInventoryItems(); }
      return;
    }
    const stateAction=action.slice(4);
    const selected=source || sources?.find(product=>product.id===fields.get('source'));
    const data=stateAction==='remove'?{item:key,revision:item.revision}:{
      name:selected?.name || fields.get('name') || item?.name || '', product:selected?.id || '',image:selected?.image || '',
      item:key,revision:item?.revision,quantity:fields.get('quantity'),location:fields.get('location'),
      unit:fields.get('unit'),expiry:fields.get('expiry'),minimum:fields.get('minimum'),
    };
    if(await this.updateInventory(stateAction,data)) {
      if(stateAction==='remove')this.inventoryRemoved=key;
      this.dialog.close(); this.renderInventoryItems();
    } else this.dialog.querySelector('#form-status').textContent=this.invText.error;
  }

  get compactCopy() {
    return this.language==='pl'
      ? {title:'Zakupy', shared:'Główna lista', newList:'Utwórz listę', listName:'Nazwa listy', listExists:'Lista o tej nazwie już istnieje.', listFailed:'Nie udało się utworzyć listy. Spróbuj ponownie.', deleteList:'Usuń listę', deleteDetails:'Produkty z tej listy zostaną usunięte.', deleteFailed:'Nie udało się usunąć listy. Spróbuj ponownie.', cancel:'Anuluj', clearMain:'Wyczyść główną listę', clearAll:'Usuń wszystkie produkty', clearDetails:'Usuniesz kupione i nieodhaczone produkty z Głównej listy.', clearCount:'Pozycje do usunięcia', clearChanged:'Lista się zmieniła. Zamknij to okno i sprawdź aktualną zawartość przed czyszczeniem.', clearFailed:'Nie udało się wyczyścić Głównej listy. Sprawdź jej zawartość i spróbuj ponownie.', mainCleared:'Usunięto produkty z Głównej listy.', add:'Dodaj', product:'Dodaj produkt', list:'Wybierz listę', done:'Kupione', empty:'Tu pojawią się Twoje zakupy.', undo:'Cofnij usunięcie', photo:'Źródła zdjęć', check:'Odhacz', uncheck:'Przywróć na listę', qty:'Zmień ilość', removed:'Usunięto z listy.', load:'Wczytywanie listy…'}
      : {title:'Shopping', shared:'Main list', newList:'Create list', listName:'List name', listExists:'A list with this name already exists.', listFailed:'Could not create the list. Please try again.', deleteList:'Delete list', deleteDetails:'The items on this list will be deleted.', deleteFailed:'Could not delete the list. Please try again.', cancel:'Cancel', clearMain:'Clear main list', clearAll:'Remove all items', clearDetails:'This removes bought and unchecked items from the Main list.', clearCount:'Items to remove', clearChanged:'The list changed. Close this dialogue and review the current items before clearing it.', clearFailed:'Could not clear the Main list. Check its items and try again.', mainCleared:'Items removed from the Main list.', add:'Add', product:'Add a product', list:'Choose list', done:'Bought', empty:'Your shopping items will appear here.', undo:'Undo removal', photo:'Photo credits', check:'Mark as bought', uncheck:'Put back on the list', qty:'Change quantity', removed:'Removed from the list.', load:'Loading list…'};
  }
  compactStore() {
    if(this.cardOptions?.show_stores===false) return '';
    const stores=this.storeLists?.stores || {};
    const selected=this.selectedStore ?? this.storeLists?.default ?? '';
    return stores[selected]?.custom===true ? selected : '';
  }
  shoppingCategoryKey(id) {
    const key=words(id).join('-');
    if(['other','others','pozostale','uncategorised','uncategorized','inne'].includes(key)) return '';
    if(Object.hasOwn(SHOPPING_CATEGORY_ALIASES,key)) return SHOPPING_CATEGORY_ALIASES[key];
    if(Object.hasOwn(SHOPPING_CATEGORIES,key)) return key;
    return id && this.categories.some(category=>category.id===id) ? id : '';
  }
  shoppingCategoryLabel(id) {
    const labels=Object.hasOwn(SHOPPING_CATEGORIES,id)?SHOPPING_CATEGORIES[id]:null;
    if(labels) return labels[this.language==='pl'?0:1];
    const category=this.categories.find(entry=>entry.id===id);
    return category?.names?.[this.language] || category?.name || (this.language==='pl'?'Pozostałe':'Other');
  }
  compactCategory(name, product, packaged, saved) {
    const catalogue=this.shoppingCategoryKey(product?.category || packaged?.uk_catalogue_category);
    return classifyShoppingProduct(name,catalogue,this.shoppingCategoryKey(saved));
  }

  compactStoreKey(store) {
    const label=normalize(this.storeLists?.stores?.[store]?.name || store || '');
    return ['lidl','tesco','aldi'].find(key=>label===key || label.startsWith(key+' ')) || '';
  }
  compactProduct(name, key, store='') {
    const product=this.products.find(item=>item.id===key) || this.findShoppingProduct(name);
    const packages=array(this.compactPackages);
    if(key?.startsWith('ean:')) return {product,packaged:packages.find(item=>'ean:'+item.ean===key)};
    const target=normalize(name).trim();
    if(!target) return {product};
    const exact=packages.filter(item=>[item.name,...Object.values(item.names || {}),...array(item.aliases)].some(label=>normalize(label).trim()===target));
    const storeKey=this.compactStoreKey(store);
    const observed=storeKey ? exact.filter(item=>Object.hasOwn(item.store_observations || {},storeKey)) : [];
    if(observed.length===1) return {product,packaged:observed[0]};
    return {product,packaged:!product&&!storeKey&&exact.length===1?exact[0]:undefined};
  }
  findShoppingProduct(name) {
    const exact=this.findProduct(name);
    const known=SHOPPING_PRODUCTS_BY_NAME.get(words(name).join(' '));
    if(exact||!known) return exact;
    return this.products.find(product=>[product.name,product.original_name,...array(product.aliases)].some(label=>SHOPPING_PRODUCTS_BY_NAME.get(words(label).join(' '))===known));
  }
  openCompactPreview(item, store) {
    const pl=this.language==='pl';
    const {product,packaged}=this.compactProduct(item.name,item.product,store);
    const retailer=this.retailerPack(item,store);
    const photo=this.compactPhoto(product,packaged,retailer);
    if(!photo) return;
    const storeKey=this.compactStoreKey(store);
    const storeLabel=storeKey&&Object.hasOwn(packaged?.store_observations || {},storeKey) ? this.storeLists.stores[store].name : '';
    const name=shoppingProductDisplayName(item.name,this.language,product,packaged);
    const packageName=retailer?.name || packaged?.names?.[this.language] || '';
    const metadata=retailer?esc(shoppingPackLabel(retailer.size,this.language)):
      packaged?[packaged.brand,packaged.quantity].filter(Boolean).map(esc).join(' · '):'';
    const exact=packaged && item.product==='ean:'+packaged.ean;
    const identification=exact?(pl?'Wybrane opakowanie':'Selected packaging'):(pl?'Podpowiedź z katalogu':'Catalogue suggestion');
    const foot=packaged?identification+(storeLabel?' · '+esc(storeLabel):''):(pl?'Zdjęcie poglądowe':'Reference photo');
    const offLink=retailer?'<a href="'+esc(retailer.page)+'" target="_blank" rel="noopener noreferrer">'+(retailer.store==='lidl'?'Lidl':'Tesco')+'</a>':packaged?.source==='open_food_facts'&&/^[0-9]{8,14}$/.test(packaged.ean)?'<a href="https://world.openfoodfacts.org/product/'+esc(packaged.ean)+'" target="_blank" rel="noopener noreferrer">Open Food Facts</a>':'';
    const scanner=this.cardTabs.includes('products')?this.button(pl?'Otwórz skaner':'Open scanner','go-scanner'):'';
    const close=this.button(pl?'Zamknij':'Close','cancel');
    this.formAction=null;
    this.dialog.classList.add('sm-product-preview');
    this.dialog.setAttribute('aria-labelledby','shopmate-preview-title');
    this.dialog.innerHTML='<h2 id="shopmate-preview-title">'+esc(name)+'</h2><div class="sm-preview-media">'+photo+'</div><div class="sm-preview-details"><small>'+foot+'</small>'+(packageName&&packageName!==name?'<strong>'+esc(packageName)+'</strong>':'')+(metadata?'<span>'+metadata+'</span>':'')+(packaged?.ean?'<small>EAN '+esc(packaged.ean)+'</small>':'')+(offLink?'<small>'+offLink+'</small>':'')+'</div><div class="actions">'+close+scanner+'</div>';
    this.dialog.showModal();
    this.hydrateCompactPhotos(this.dialog);
    this.playAppearanceEffect(this.dialog.querySelector('.sm-preview-media'));
  }

  async loadCompactPackages() {
    if(!this._hass?.callWS || this.compactPackages || this.loadingCompactPackages) return;
    this.loadingCompactPackages=true;
    try {
      this.compactPackages=array(await this._hass.callWS({type:'shopmate/catalogue/list'}));
      this.paintCompactShopping();
    } catch {} finally { this.loadingCompactPackages=false; }
  }
  retailerPack(item, store) {
    if(this.cardOptions?.product_art!=='retailer'||item.product?.startsWith('ean:')) return;
    const shop=words(item.shop).join(' ') || this.compactStoreKey(store);
    return shopmateRetailPack(item.name,item.variant,shop);
  }
  compactPhoto(product, packaged, retailer) {
    if(!this.cardPhotos) return '';
    if(retailer) return '<img class="sm-thumb" alt="" src="'+esc(retailer.image)+'" loading="lazy" decoding="async" referrerpolicy="no-referrer">';
    if(this.cardOptions?.product_art==='retailer') return '';
    if(packaged?.image) return '<img class="sm-thumb" alt="" data-compact-photo="'+esc(packaged.image)+'" decoding="async">';
    if(!product?.image_url) return '';
    let source;
    try { source=new URL(product.image_url,document.baseURI); } catch { return ''; }
    if(source.origin!==window.location.origin || !['https:','http:'].includes(source.protocol)) return '';
    return '<img class="sm-thumb" alt="" src="'+esc(source.href)+'" loading="lazy" decoding="async" referrerpolicy="no-referrer">';
  }
  hydrateCompactPhotos(host) {
    this.packageImages ||= new Map();
    for(const photo of host.querySelectorAll('.sm-thumb')) {
      const button=photo.closest('.sm-preview-thumb');
      const loaded=()=>{
        if(!button) return;
        button.dataset.photoReady='';
        button.disabled=false;
        button.removeAttribute('aria-hidden');
      };
      const failed=()=>{
        if(!button) photo.hidden=true;
      };
      photo.addEventListener('load',loaded,{once:true});
      photo.addEventListener('error',failed,{once:true});
      const name=photo.dataset.compactPhoto;
      if(!name) {
        if(photo.complete) {
          if(photo.naturalWidth) loaded();
          else failed();
        }
        continue;
      }
      if(!this.packageImages.has(name)) {
        if(this.packageImages.size>=32) this.packageImages.delete(this.packageImages.keys().next().value);
        this.packageImages.set(name,this._hass.callWS({type:'shopmate/catalogue/image',name}).catch(error=>{this.packageImages.delete(name);throw error;}));
      }
      void this.packageImages.get(name).then(({mime,base64})=>{
        if(!photo.isConnected) return;
        if(['image/jpeg','image/png','image/webp'].includes(mime)&&base64) photo.src='data:'+mime+';base64,'+base64;
        else failed();
      }).catch(failed);
    }
  }

  compactItems(store) {
    return store ? Object.entries(this.storeLists.stores[store].items).map(([uid,item])=>({...item,uid,done:item.bought})) : this.items.map(item=>({...this.parseItem(item),uid:item.uid,done:item.status==='completed'}));
  }
  async loadCompactProgress() {
    const user=this._hass?.user?.id;
    if(!user || !this._hass?.callWS || this.compactProgressUser===user) return;
    this.compactProgressUser=user;
    this.compactProgressBaselines=null;
    this.compactProgressDeadlines={};
    this.compactUndoBought=null;
    clearTimeout(this.compactProgressTimer);
    this.compactLastProgress=new Map();
    let saved;
    try { saved=JSON.parse(localStorage.getItem('shopmate-shopping-progress:'+user) || 'null'); } catch {}
    try {
      const remote=await this._hass.callWS({type:'frontend/get_user_data',key:'shopmate-shopping-progress'});
      if(remote?.value && typeof remote.value==='object') saved=remote.value;
    } catch {}
    if(this._hass?.user?.id!==user) return;
    const validScope=scope=>scope.startsWith('todo:')||scope.startsWith('todo.')||scope.startsWith('store:');
    this.compactProgressBaselines=Object.fromEntries(Object.entries(saved?.baselines || saved || {}).filter(([scope,ids])=>validScope(scope)&&Array.isArray(ids)).map(([scope,ids])=>[scope,ids.filter(id=>typeof id==='string')]));
    const now=Date.now();
    this.compactProgressDeadlines=Object.fromEntries(Object.entries(saved?.deadlines || {}).filter(([scope,deadline])=>validScope(scope)&&Number.isFinite(deadline)&&deadline<=now+60000));
    this.paintCompactShopping();
  }
  saveCompactProgress() {
    const user=this._hass?.user?.id;
    if(!user || !this.compactProgressBaselines) return;
    const snapshot={baselines:{...this.compactProgressBaselines},deadlines:{...this.compactProgressDeadlines}};
    try { localStorage.setItem('shopmate-shopping-progress:'+user,JSON.stringify(snapshot)); } catch {}
    this.compactProgressWrite=Promise.resolve(this.compactProgressWrite).catch(()=>{}).then(async()=>{
      if(this._hass?.user?.id===user) await this._hass.callWS({type:'frontend/set_user_data',key:'shopmate-shopping-progress',value:snapshot});
    }).catch(()=>{});
  }
  compactProgressCounts(scope,pending,completed) {
    const state=this.compactProgressBaselines;
    if(!state) return null;
    if(!Object.hasOwn(state,scope)) {
      state[scope]=completed.map(item=>item.uid).filter(Boolean);
      this.saveCompactProgress();
    } else {
      const active=new Set(pending.map(item=>item.uid));
      if(state[scope].some(id=>active.has(id))) {
        state[scope]=state[scope].filter(id=>!active.has(id));
        this.saveCompactProgress();
      }
    }
    const previous=new Set(state[scope]);
    const bought=completed.filter(item=>item.uid&&!previous.has(item.uid)).length;
    return {bought,left:pending.length,total:bought+pending.length};
  }

  compactResetRound(scope,completed) {
    this.compactProgressBaselines[scope]=completed.map(item=>item.uid).filter(Boolean);
    delete this.compactProgressDeadlines[scope];
    this.saveCompactProgress();
  }
  compactRound(scope,pending,completed,now=Date.now()) {
    const counts=this.compactProgressCounts(scope,pending,completed);
    if(!counts) return null;
    const deadlines=this.compactProgressDeadlines;
    if(counts.left || !counts.bought) {
      if(Object.hasOwn(deadlines,scope)) {
        delete deadlines[scope];
        this.saveCompactProgress();
      }
      return {...counts,deadline:0};
    }
    let deadline=deadlines[scope];
    if(!deadline) {
      deadline=now+60000;
      deadlines[scope]=deadline;
      this.saveCompactProgress();
    }
    if(now>=deadline) {
      this.compactResetRound(scope,completed);
      return {bought:0,left:0,total:0,deadline:0};
    }
    return {...counts,deadline};
  }
  paintCompactProgress(host,store,pending,completed) {
    clearTimeout(this.compactProgressTimer);
    const section=host.querySelector('.sm-trip-progress');
    if(this.cardOptions?.show_progress===false) { section.hidden=true; return; }
    const ready=store || (this.hasList&&!this.listFailed);
    const scope=store?'store:'+store:this.todoListId;
    const now=Date.now();
    const counts=ready&&this.compactRound(scope,pending,completed,now);
    section.hidden=!counts?.total;
    if(!counts?.total) {
      if(counts) {
        this.compactLastProgress.delete(scope);
        const fill=section.querySelector('.sm-trip-fill');
        fill.dataset.scope='';
        fill.style.transform='scaleX(0)';
        section.dataset.bought='0';
      }
      return;
    }
    const {bought,left,total,deadline}=counts;
    const pl=this.language==='pl';
    const finished=Boolean(deadline);
    const percentage=Math.round(bought/total*100);
    const message=(pl?'Kupione: ':'Bought: ')+bought+(pl?' z ':' of ')+total;
    const label=section.querySelector('strong');
    const heading=finished?(pl?'Gratulacje, wszystko kupione!':'Well done, everything is bought!'):message;
    if(label.textContent!==heading) label.textContent=heading;
    section.dataset.finished=String(finished);
    section.querySelector('.sm-trip-percent').textContent=percentage+'%';
    const leftLabel=section.querySelector('.sm-trip-left');
    leftLabel.hidden=finished;
    leftLabel.textContent=(pl?'Zostało: ':'Left: ')+left;
    const countdown=section.querySelector('.sm-trip-countdown');
    countdown.hidden=!finished;
    const seconds=finished?Math.ceil((deadline-now)/1000):0;
    countdown.textContent=finished?(pl?'Pasek zniknie za ':'Progress bar hides in ')+seconds+' s':'';
    section.querySelector('.sm-trip-reset').hidden=finished||!bought;
    section.querySelector('.sm-trip-undo').hidden=!finished||Boolean(store)||!completed.some(item=>item.uid===this.compactUndoBought);
    const meter=section.querySelector('[role=progressbar]');
    meter.setAttribute('aria-valuenow',String(percentage));
    meter.setAttribute('aria-valuetext',message);
    const fill=section.querySelector('.sm-trip-fill');
    const previous=this.compactLastProgress.get(scope) ?? percentage;
    const scale='scaleX('+percentage/100+')';
    fill.dataset.target=scale;
    if(fill.dataset.scope!==scope) {
      fill.dataset.scope=scope;
      fill.style.transform='scaleX('+previous/100+')';
      requestAnimationFrame(()=>{if(fill.isConnected&&fill.dataset.scope===scope&&fill.dataset.target===scale)fill.style.transform=scale;});
    } else fill.style.transform=scale;
    if(bought>(Number(section.dataset.bought)||0) && percentage>previous) this.playAppearanceEffect(section.querySelector('.sm-trip-percent'));
    section.dataset.bought=String(bought);
    this.compactLastProgress.set(scope,percentage);
    if(finished) this.compactProgressTimer=setTimeout(()=>{
      if(!host.isConnected||this.compactStore()!==store)return;
      const items=this.compactItems(store);
      this.paintCompactProgress(host,store,items.filter(item=>!item.done),items.filter(item=>item.done));
    },Math.max(10,deadline-now-(seconds-1)*1000));
  }

  get foldCopy() {
    return this.language==='pl'
      ? {open:'Zobacz całą listę',close:'Zwiń',pause:'Wstrzymaj rotację',resume:'Wznów rotację',preview:'Podgląd zakupów',previous:'Poprzednie produkty',next:'Następne produkty',options:'Opcje podglądu',position:'Strona podglądu'}
      : {open:'View full list',close:'Collapse',pause:'Pause rotation',resume:'Resume rotation',preview:'Shopping preview',previous:'Previous products',next:'Next products',options:'Preview options',position:'Preview page'};
  }
  foldHeaderControls() {
    const copy=this.foldCopy;
    if(this.foldStyle==='mini') {
      const {glyph,colour}=miniAppearance(this.cardOptions);
      return '<button type="button" class="sm-mini-open" data-do="compact-fold-open" aria-controls="sm-full-shopping" aria-expanded="false" style="--sm-mini-icon-color:'+colour+'" hidden>'+
        '<span class="sm-mini-icon">'+icon(glyph)+'</span><span class="sm-mini-copy"><strong>'+this.compactCopy.title+'</strong><span class="sm-mini-summary"></span></span>'+icon('mdi:chevron-right')+'</button>'+
        '<div class="sm-fold-header"><button class="btn sm-fold-collapse" data-do="compact-fold-close" type="button" aria-controls="sm-full-shopping" aria-expanded="true">'+icon('mdi:chevron-up')+copy.close+'</button></div>';
    }
    const menu='<details class="sm-fold-menu" hidden><summary aria-label="'+copy.options+'">'+icon('mdi:dots-horizontal')+'</summary><button class="btn sm-fold-pause" data-do="compact-fold-pause" type="button"></button></details>';
    const tools='<div class="sm-fold-tools" hidden>'+menu+'<button class="btn sm-fold-open" type="button" data-do="compact-fold-open" aria-controls="sm-full-shopping" aria-expanded="false">'+icon('mdi:clipboard-list-outline')+copy.open+'</button></div>';
    return '<div class="sm-fold-header">'+tools+'<button class="btn sm-fold-collapse" data-do="compact-fold-close" type="button" aria-controls="sm-full-shopping" aria-expanded="true">'+icon('mdi:chevron-up')+copy.close+'</button></div>';
  }
  foldPreviewMarkup() {
    const copy=this.foldCopy;
    const navigation='<div class="sm-fold-pager" role="group" aria-label="'+copy.position+'" hidden>'+
      '<button type="button" data-do="compact-fold-prev" aria-label="'+copy.previous+'">'+icon('mdi:chevron-left')+'</button>'+
      '<span class="sm-fold-page"></span>'+
      '<button type="button" data-do="compact-fold-next" aria-label="'+copy.next+'">'+icon('mdi:chevron-right')+'</button></div>';
    return '<section class="sm-fold-preview" aria-label="'+copy.preview+'" hidden><ul class="sm-fold-items" aria-label="'+copy.preview+'"></ul>'+navigation+'<p class="sm-fold-empty" hidden></p><p class="sm-fold-message" role="status" hidden></p></section>';
  }
  syncFoldView() {
    const folded=this.foldShowsPreview;
    this.root.dataset.shoppingFolded=String(folded);
    const mini=folded&&this.foldStyle==='mini';
    this.root.toggleAttribute('data-mini-preview',mini);
    this.root.toggleAttribute('data-fold-idle-motion',folded&&!mini&&this.foldAnimationStyle!=='none');
    this.navigation.hidden=folded||this.cardTabs.length===1;
    const preview=this.main.querySelector('.sm-fold-preview');
    const full=this.main.querySelector('.sm-full-shopping');
    const collapse=this.root.querySelector('.sm-fold-collapse');
    const tools=this.root.querySelector('.sm-fold-tools');
    const miniButton=this.root.querySelector('.sm-mini-open');
    if(preview) preview.hidden=!folded;
    if(full) full.hidden=folded;
    if(collapse) collapse.hidden=folded;
    if(tools) tools.hidden=!folded;
    if(miniButton) miniButton.hidden=!mini;
    if(!mini) this.miniAnimation?.cancel();
    this.scheduleMiniAnimation();
    if(!folded) {
      this.foldSwipe=null;
      clearTimeout(this.foldTimer);
      this.foldTimer=null;
    }
  }
  get miniMotionFrames() {
    const choice=this.cardOptions?.mini_motion ?? SM_FOLD_DEFAULTS.mini_motion;
    return Object.hasOwn(SM_MINI_FRAMES,choice)?SM_MINI_FRAMES[choice]:null;
  }
  paintMiniPreview(store, entries, ready) {
    const button=this.root.querySelector('.sm-mini-open');
    if(!button) return;
    const pl=this.language==='pl';
    const count=entries.length;
    const summary=button.querySelector('.sm-mini-summary');
    const first=entries[0];
    let label=pl?'0 produktów':'0 items';
    if(!ready&&!count) label=this.listFailed&&!store?this.t(48):this.compactCopy.load;
    if(first) {
      const {item,product,packaged}=first;
      label=shoppingProductDisplayName(item.name,this.language,product,packaged);
      if(item.quantity>1) label+=' ×'+item.quantity;
      if(count>1) label+=' · +'+(count-1);
    }
    if(summary.textContent!==label) summary.textContent=label;
    button.setAttribute('aria-label',this.foldCopy.open+' · '+label);
    button.toggleAttribute('data-has-products',count>0);
    const user=this._hass?.user?.id;
    const previous=this.miniListState;
    const sameList=previous?.store===store&&previous?.user===user;
    if(!sameList||!count) this.miniArrivalPending=false;
    if(ready) {
      this.miniListState={store,user,count};
      if(sameList&&previous.count===0&&count>0) this.miniArrivalPending=true;
    }
    this.playMiniArrival();
  }
  playMiniArrival() {
    if(!this.miniArrivalPending||!this.foldShowsPreview||this.foldStyle!=='mini') return;
    this.miniArrivalPending=false;
    this.playMiniAnimation();
  }
  playMiniAnimation(requireOnScreen=false) {
    const frames=this.miniMotionFrames;
    if(!this.isConnected||!frames||document.hidden||matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const icon=this.root.querySelector('.sm-mini-open:not([hidden]) .sm-mini-icon');
    if(!icon) return;
    if(requireOnScreen) {
      const {top,bottom,left,right}=icon.getBoundingClientRect();
      if(bottom<=0||top>=window.innerHeight||right<=0||left>=window.innerWidth) return;
    }
    this.miniAnimation?.cancel();
    this.miniAnimation=icon.animate(frames,{duration:550,easing:'ease-in-out'});
  }
  scheduleMiniAnimation() {
    if(!this.isConnected||this.foldStyle!=='mini'||!this.foldShowsPreview||this.cardOptions?.mini_idle!==true||!this.miniMotionFrames||matchMedia('(prefers-reduced-motion: reduce)').matches) {
      clearTimeout(this.miniTimer);
      this.miniTimer=null;
      return;
    }
    if(this.miniTimer!=null) return;
    this.miniTimer=setTimeout(()=>{
      this.miniTimer=null;
      this.playMiniAnimation(true);
      this.scheduleMiniAnimation();
    },SM_MINI_IDLE_DELAY);
  }
  get foldPageCount() { return Math.ceil(this.foldItems.length/this.foldProductLimit); }
  paintFoldPreview(restoreFocus=true) {
    const preview=this.main.querySelector('.sm-fold-preview');
    if(!preview) return;
    const copy=this.foldCopy;
    const shopCopy=this.compactCopy;
    const list=preview.querySelector('.sm-fold-items');
    const empty=preview.querySelector('.sm-fold-empty');
    const message=preview.querySelector('.sm-fold-message');
    const menu=this.root.querySelector('.sm-fold-menu');
    const pager=preview.querySelector('.sm-fold-pager');
    const previous=pager.querySelector('[data-do=compact-fold-prev]');
    const next=pager.querySelector('[data-do=compact-fold-next]');
    const selectedList=this.storeLists?.stores?.[this.foldStore]?.name || shopCopy.shared;
    const listName=this.root.querySelector('.sm-brand-list-name');
    if(listName.textContent!==selectedList) listName.textContent=selectedList;
    this.foldPage=Math.min(this.foldPage,Math.max(0,this.foldPageCount-1));
    const paged=this.foldPageCount>1;
    const showArrows=this.cardOptions?.fold_arrows!==false;
    const showChecks=this.cardOptions?.fold_check!==false;
    menu.hidden=this.cardOptions?.fold_rotate!==true||!paged;
    if(menu.hidden) menu.open=false;
    menu.querySelector('.sm-fold-pause').textContent=this.foldPaused?copy.resume:copy.pause;
    pager.hidden=!paged;
    pager.querySelector('.sm-fold-page').textContent=(this.foldPage+1)+' / '+this.foldPageCount;
    previous.hidden=next.hidden=!showArrows;
    previous.disabled=this.foldPage===0;
    next.disabled=this.foldPage>=this.foldPageCount-1;
    list.tabIndex=paged&&!showArrows?0:-1;
    list.toggleAttribute('data-paged',paged);
    list.toggleAttribute('data-checks',showChecks&&this.foldItems.some(({item})=>item.uid));
    list.toggleAttribute('data-rotating',paged);
    list.toggleAttribute('data-rotating-two',paged&&this.foldProductLimit===2);
    const start=this.foldPage*this.foldProductLimit;
    const entries=this.foldItems.slice(start,start+this.foldProductLimit);
    empty.hidden=entries.length>0;
    empty.textContent=this.foldStore||this.hasList?(this.listFailed&&!this.foldStore?this.t(48):shopCopy.empty):shopCopy.load;
    const error=this.compactNotice===this.t(29);
    message.hidden=!error;
    message.textContent=error?this.compactNotice:'';
    const markup=entries.map(({item,product,packaged,category})=>{
      const style=Object.hasOwn(SHOPPING_CATEGORY_ICONS,category)?category:'other';
      const name=esc(shoppingProductDisplayName(item.name,this.language,product,packaged));
      const quantity=this.cardOptions?.fold_quantity!==false?'<small class="sm-fold-quantity">×'+esc(item.quantity || 1)+'</small>':'';
      const check=showChecks&&item.uid?'<button type="button" class="sm-fold-check" data-do="compact-check" data-key="'+esc(item.uid)+'" aria-label="'+shopCopy.check+': '+name+'"><span aria-hidden="true"></span></button>':'';
      return '<li class="sm-fold-item" data-category="'+style+'"><span class="sm-fold-icon">'+icon(SHOPPING_CATEGORY_ICONS[style])+'</span>'+quantity+check+'<span class="sm-fold-product" title="'+name+'">'+name+'</span></li>';
    }).join('');
    if(list.dataset.markup===markup) return;
    const active=this.shadowRoot.activeElement;
    const focusKey=active?.classList.contains('sm-fold-check')?active.dataset.key:undefined;
    list.innerHTML=markup;
    list.dataset.markup=markup;
    if(restoreFocus&&focusKey&&this.foldShowsPreview) {
      const checks=[...list.querySelectorAll('.sm-fold-check')];
      (checks.find(button=>button.dataset.key===focusKey)||checks[0]||this.root.querySelector('.sm-fold-open')).focus({preventScroll:true});
    }
  }
  finishFoldSwipe(event) {
    const start=this.foldSwipe;
    if(start?.id!==event.pointerId) return;
    this.foldSwipe=null;
    const dx=event.clientX-start.x;
    const dy=event.clientY-start.y;
    if(Math.abs(dx)<36||Math.abs(dx)<Math.abs(dy)*1.4) return;
    this.foldSwipedUntil=performance.now()+350;
    this.changeFoldPage(dx<0?1:-1,false);
  }
  changeFoldPage(direction,restoreFocus=true) {
    if(!this.foldShowsPreview||this.foldPageCount<2) return;
    const page=Math.max(0,Math.min(this.foldPage+direction,this.foldPageCount-1));
    if(page===this.foldPage) return;
    this.foldPage=page;
    this.paintFoldPreview(restoreFocus);
    const items=this.main.querySelector('.sm-fold-items');
    this.animateFoldItems([...items.children],direction);
    clearTimeout(this.foldTimer);
    this.foldTimer=null;
    this.scheduleFoldRotation();
  }
  scheduleFoldRotation() {
    const enabled=this.isConnected&&this.foldShowsPreview&&this.foldStyle!=='mini'&&this.cardOptions?.fold_rotate===true&&!this.foldPaused&&this.foldPageCount>1;
    if(!enabled) {
      clearTimeout(this.foldTimer);
      this.foldTimer=null;
      return;
    }
    if(this.foldTimer) return;
    const requested=String(this.cardOptions?.fold_interval);
    const delay=Number(SM_FOLD_INTERVALS.includes(requested)?requested:'6')*1000;
    this.foldTimer=setTimeout(()=>{
      this.foldTimer=null;
      const items=this.main.querySelector('.sm-fold-items');
      const preview=items?.closest('.sm-fold-preview');
      const tools=this.root.querySelector('.sm-fold-tools');
      const active=this.shadowRoot.activeElement;
      if(this.foldShowsPreview&&!this.foldPaused&&this.foldPageCount>1&&!document.hidden&&!this.saving&&!this.updatingStores&&!this.foldSwipe&&preview&&!items.matches(':hover')&&!preview.contains(active)&&!tools.contains(active)&&!tools.querySelector('.sm-fold-menu').open) {
        this.foldPage=(this.foldPage+1)%this.foldPageCount;
        this.paintFoldPreview();
        this.animateFoldItems([...items.children]);
      }
      this.scheduleFoldRotation();
    },delay);
  }
  get foldAllowsMotion() {
    return this.foldAnimationStyle!=='none'&&this.cardAppearance.effect!=='none'&&!matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  animateFoldItems(elements,direction=0) {
    if(!this.foldAllowsMotion) return;
    const tiles=this.foldStyle==='tiles';
    elements.forEach((element,index)=>{
      const frames=direction?[{opacity:.25,transform:'translateX('+(direction*18)+'px)'},{opacity:1,transform:'none'}]:foldMotionFrames(tiles);
      element.animate(frames,foldMotionTiming(this.foldAnimationStyle,index));
    });
  }
  setFoldOpen(open) {
    if(this.foldStyle==='standard'||this.page!=='shopping'||open===Boolean(this.foldOpen)) return;
    const animateFold=this.foldStyle!=='mini'&&this.foldAllowsMotion;
    const animateHeight=animateFold&&!matchMedia('(max-width:640px), (pointer:coarse)').matches;
    const before=animateHeight?this.root.getBoundingClientRect().height:0;
    this.foldResize?.cancel();
    this.foldOpen=open;
    this.syncFoldView();
    if(!open) {
      this.paintFoldPreview();
      this.playMiniArrival();
    }
    if(animateFold) {
      if(animateHeight) {
        const after=this.root.getBoundingClientRect().height;
        this.foldResize=this.root.animate([{height:before+'px',overflow:'clip'},{height:after+'px',overflow:'clip'}],{
          duration:this.foldAnimationStyle==='spring'?375:275,easing:'cubic-bezier(.22,.85,.26,1)'
        });
      }
      const items=open?[this.main.querySelector('.sm-list-box')].filter(Boolean):[...this.main.querySelectorAll('.sm-fold-item')];
      this.animateFoldItems(items);
    }
    this.root.querySelector(open?'.sm-fold-collapse':'.sm-fold-open,.sm-mini-open')?.focus({preventScroll:true});
    this.scheduleFoldRotation();
  }
  compactShopping() {
    const copy=this.compactCopy;
    const pl=this.language==='pl';
    const storeChoices=[{id:'',name:pl?'Sklep':'Store'},...shoppingItemStores(this.cardOptions).map(name=>({id:name,name}))];
    const shop='<label class="sm-draft-field">'+icon('mdi:store-outline')+'<select class="sm-add-shop" name="shop" aria-label="'+(pl?'Sklep (opcjonalnie)':'Store (optional)')+'" hidden disabled>'+this.options(storeChoices,'')+'</select></label>';
    const qty='<span class="sm-qty-stepper sm-add-qty" role="group" aria-label="'+(pl?'Ilość produktu':'Product quantity')+'" hidden><span class="sm-count" aria-live="polite">×1</span><button type="button" data-do="compact-draft-qty-up" aria-label="'+(pl?'Zwiększ ilość przed dodaniem':'Increase quantity before adding')+'">'+icon('mdi:chevron-up')+'</button><button type="button" data-do="compact-draft-qty-down" aria-label="'+(pl?'Zmniejsz ilość przed dodaniem':'Decrease quantity before adding')+'" disabled>'+icon('mdi:chevron-down')+'</button></span>';
    const pack='<label class="sm-draft-field">'+icon('mdi:package-variant-closed')+'<select class="sm-add-pack" name="variant" aria-label="'+(pl?'Rozmiar opakowania':'Package size')+'" hidden disabled></select></label>';
    const progress='<div class="sm-trip-progress" hidden><div class="sm-trip-top"><strong aria-live="polite"></strong><span class="sm-trip-percent"></span></div><div class="sm-trip-track" role="progressbar" aria-label="'+(pl?'Postęp zakupów':'Shopping progress')+'" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><span class="sm-trip-fill"></span></div><div class="sm-trip-bottom"><span class="sm-trip-left"></span><span class="sm-trip-countdown" hidden></span><span class="sm-trip-actions"><button type="button" class="btn sm-trip-reset" data-do="compact-progress-reset" hidden>'+(pl?'Nowe zakupy':'Start new trip')+'</button><button type="button" class="btn sm-trip-reset sm-trip-undo" data-do="compact-progress-undo" hidden>'+(pl?'Cofnij odhaczenie':'Undo last check')+'</button></span></div></div>';
    return '<section class="sm-compact"><div class="sm-list-box"><div class="sm-list-head"><h1>'+copy.title+' <small id="sm-shopping-count"></small></h1><span class="sm-store-picker"><select class="sm-list-select" id="store-filter" aria-label="'+copy.list+'"></select><button class="btn sm-create-list" type="button" data-do="compact-new-list">'+copy.newList+'</button><button class="btn sm-delete-list" type="button" data-do="compact-delete-list" aria-label="'+copy.deleteList+'" title="'+copy.deleteList+'" hidden>'+icon('mdi:trash-can-outline')+copy.deleteList+'</button><button class="btn sm-store-link" type="button" data-do="compact-catalogue" hidden></button></span></div><form class="sm-quick-add" id="sm-quick-add"><input id="sm-product-input" name="product" type="text" role="combobox" autocomplete="off" aria-autocomplete="list" aria-expanded="false" aria-controls="sm-product-suggestions" aria-label="'+copy.product+'" placeholder="'+copy.product+'" maxlength="150" required><span class="sm-add-controls"><span class="sm-draft-details">'+pack+shop+'</span>'+qty+'<button class="btn primary" type="submit">'+copy.add+'</button></span></form><div class="sm-suggestions" id="sm-product-suggestions" role="listbox" aria-label="'+(pl?'Podpowiedzi produktów':'Product suggestions')+'" hidden></div>'+progress+'<div class="sm-shopping-status" role="status"></div><section id="sm-shared-list"><div id="sm-compact-rows"></div></section></div></section>';
  }
  captureShoppingPosition(container) {
    if(!container?.isConnected) return null;
    const viewport=this.ownerDocument.defaultView;
    let scroller=this.ownerDocument.scrollingElement;
    for(let parent=this;parent;parent=parent.parentElement || parent.getRootNode().host) {
      if(parent.scrollHeight>parent.clientHeight&&/^(auto|scroll|overlay)$/.test(viewport.getComputedStyle(parent).overflowY)) {
        scroller=parent;
        break;
      }
    }
    if(!scroller) return null;
    const bounds=scroller===this.ownerDocument.scrollingElement?null:scroller.getBoundingClientRect();
    const scrollportTop=bounds?bounds.top+scroller.clientTop:0;
    const top=Math.max(0,scrollportTop);
    const bottom=Math.min(viewport.innerHeight,bounds?scrollportTop+scroller.clientHeight:viewport.innerHeight);
    const list=container.getBoundingClientRect();
    if(list.top>top||list.bottom<=top) return null;
    const anchors=[];
    let above;
    let below;
    for(const row of container.querySelectorAll('[data-shopping-row]')) {
      const rect=row.getBoundingClientRect();
      if(!rect.height) continue;
      const anchor={id:row.dataset.shoppingRow,done:row.dataset.done,top:rect.top};
      if(rect.bottom<=top+Math.min(16,rect.height/2)) above=anchor;
      else if(rect.top<bottom) anchors.push(anchor);
      else { below=anchor; break; }
    }
    if(below) anchors.push(below);
    if(above) anchors.push(above);
    return anchors.length?{scroller,anchors}:null;
  }
  restoreShoppingPosition(container, position) {
    if(!position||!container) return;
    const rows=[...container.querySelectorAll('[data-shopping-row]')];
    for(const anchor of position.anchors) {
      const row=rows.find(item=>item.dataset.shoppingRow===anchor.id&&item.dataset.done===anchor.done&&item.getBoundingClientRect().height);
      if(!row) continue;
      const offset=row.getBoundingClientRect().top-anchor.top;
      if(Math.abs(offset)>=1) position.scroller.scrollBy({top:offset,behavior:'instant'});
      break;
    }
  }
  paintCompactShopping(focus) {
    const host=this.main.querySelector('.sm-compact');
    if(!host) return;
    const copy=this.compactCopy;
    const store=this.compactStore();
    const container=host.querySelector('#sm-compact-rows');
    const position=container.dataset.store===store?this.captureShoppingPosition(container):null;
    container.dataset.store=store;
    const picker=host.querySelector('#store-filter');
    const form=host.querySelector('#sm-quick-add');
    form.dataset.shared=String(!store);
    const showStores=this.cardOptions?.show_stores!==false;
    picker.hidden=!showStores;
    host.querySelector('.sm-create-list').hidden=!showStores;
    this.paintCompactDraftShop(form,store);
    host.querySelector('.sm-delete-list').hidden=!store;
    const lists=Object.entries(this.storeLists?.stores || {}).filter(([,list])=>list.custom===true).map(([id,list])=>({id,name:list.name}));
    const options=this.options([{id:'',name:copy.shared},...lists],'');
    if(picker.dataset.options!==options) {
      picker.innerHTML=options;
      picker.dataset.options=options;
    }
    picker.value=store;
    const index=lists.findIndex(list=>list.id===store)+1;
    const hue=(215+index*137.508)%360;
    picker.style.setProperty('--sm-list-color','hsl('+hue+' 70% '+(this.root.classList.contains('dark')?'64%':'44%')+')');
    const shopLink=host.querySelector('.sm-store-link');
    shopLink.hidden=!this.cardTabs.includes('products')||!this.compactStoreKey(store);
    shopLink.textContent=store ? (this.language==='pl'?'Opakowania · ':'Packaged products · ')+this.storeLists.stores[store].name : '';
    const items=this.compactItems(store);
    const pending=items.filter(item=>!item.done);
    const completed=items.filter(item=>item.done);
    this.paintCompactProgress(host,store,pending,completed);
    const groups=new Map();
    for(const item of pending) {
      const match=this.compactProduct(item.name,item.product,store);
      const category=this.compactCategory(item.name,match.product,match.packaged,item.category);
      if(!groups.has(category)) groups.set(category,[]);
      groups.get(category).push({item,...match});
    }
    const keys=[...new Set([...this.categories.map(category=>this.shoppingCategoryKey(category.id)),...Object.keys(SHOPPING_CATEGORIES),...groups.keys()].filter(Boolean)),''];
    const renderRow=({item,product,packaged})=>{
      const name=esc(shoppingProductDisplayName(item.name,this.language,product,packaged)), uid=esc(item.uid || '');
      const toggle='<button class="sm-product-toggle" type="button" data-do="compact-check" data-key="'+uid+'" aria-label="'+(item.done?(store?copy.done:copy.uncheck):copy.check)+': '+name+'" aria-pressed="'+Boolean(item.done)+'"'+(!uid||(store&&item.done)?' disabled':'')+'><span class="sm-tick" aria-hidden="true">'+(item.done?icon('mdi:check'):'')+'</span></button>';
      const retailer=this.retailerPack(item,store);
      const photo=this.compactPhoto(product,packaged,retailer);
      const art=this.cardOptions?.product_art ?? (this.cardPhotos?'photos':'none');
      const style=this.compactCategory(item.name,product,packaged,item.category);
      const gallery=art==='icons'||(art==='retailer'&&!retailer)?'<span class="sm-product-art" aria-hidden="true">'+icon(SHOPPING_CATEGORY_ICONS[style]||SHOPPING_CATEGORY_ICONS.other)+'</span>':'';
      const photoLabel=this.language==='pl'?'Pokaż zdjęcie':'View product photo';
      const fallback='<span class="sm-photo-fallback" aria-hidden="true">'+icon(SHOPPING_CATEGORY_ICONS[style]||SHOPPING_CATEGORY_ICONS.other)+'</span>';
      const preview=(art==='photos'||art==='retailer')&&photo&&uid?'<button class="sm-product-art sm-preview-thumb" type="button" data-do="compact-preview" data-key="'+uid+'" aria-label="'+photoLabel+': '+name+'" aria-hidden="true" disabled>'+photo+fallback+'</button>':gallery;
      const savedPack=item.variant&&!['szt.','pcs'].includes(item.variant)?shoppingPackLabel(item.variant,this.language):'';
      const packageSize=savedPack || (packaged?.quantity?shoppingPackLabel(packaged.quantity,this.language):'');
      const shop=normalize(item.shop || '').trim();
      const shopLabel=shop==='lidl'?'Lidl':shop==='tesco'?'Tesco':item.shop || '';
      const adjusting=this.compactQuantity?.store===store&&this.compactQuantity.key===item.uid;
      const packLabel=!packageSize?'':!savedPack||item.done||!uid?'<span class="sm-product-pack">'+esc(packageSize)+'</span>':'<button class="sm-product-pack" type="button" data-do="compact-edit" data-key="'+uid+'" aria-label="'+(this.language==='pl'?'Zmień rozmiar opakowania':'Change package size')+' · '+name+' · '+esc(packageSize)+'">'+esc(packageSize)+'</button>';
      const shopBadge=!store&&shopLabel?'<span class="sm-product-store" title="'+(this.language==='pl'?'Sklep':'Store')+' · '+esc(shopLabel)+'">'+icon('mdi:store-outline')+esc(shopLabel)+'</span>':'';
      const editLabel=this.language==='pl'?'Edytuj produkt':'Edit item';
      const edit=store&&adjusting&&!item.done&&!savedPack?'<button class="sm-product-pack" type="button" data-do="compact-edit" data-key="'+uid+'">'+icon('mdi:pencil-outline')+editLabel+'</button>':'';
      const meta=packLabel||shopBadge||edit?'<span class="sm-product-meta">'+packLabel+shopBadge+edit+'</span>':'';
      const label='<span class="sm-product-copy">'+name+meta+'</span>';
      const amount=item.quantity || 1;
      const pl=this.language==='pl';
      const step=(action,glyph,label,disabled)=>'<button type="button" data-do="'+action+'" data-key="'+uid+'" aria-label="'+label+': '+name+'"'+(!uid||disabled?' disabled':'')+'>'+icon(glyph)+'</button>';
      const count='<span class="sm-count">×'+esc(amount)+'</span>';
      const quantity=item.done||!uid?count:'<span class="sm-row-quantity">'+
        '<button class="sm-qty-toggle" type="button" data-do="compact-qty-toggle" data-key="'+uid+'" aria-expanded="'+adjusting+'" aria-label="'+copy.qty+' · '+name+' · ×'+esc(amount)+'">'+count+icon(adjusting?'mdi:chevron-up':'mdi:chevron-down')+'</button>'+
        (adjusting?'<span class="sm-row-steps" role="group" aria-label="'+copy.qty+'">'+step('compact-qty-up','mdi:chevron-up',pl?'Zwiększ ilość':'Increase quantity',amount>=100)+step('compact-qty-down','mdi:chevron-down',pl?'Zmniejsz ilość':'Decrease quantity',amount<=1)+'</span>':'')+'</span>';
      const remove=(this.cardShowRemove ?? this.settings.showRemove) ? '<button class="btn" type="button" data-do="compact-remove" data-key="'+uid+'" aria-label="'+this.t(16)+': '+name+'"'+(!uid?' disabled':'')+'>'+icon('mdi:trash-can-outline')+'</button>' : '';
      return '<div class="sm-product-row"'+(uid?' data-shopping-row="'+uid+'"':'')+' data-done="'+Boolean(item.done)+'">'+toggle+preview+label+'<div class="sm-product-buttons">'+(this.cardOptions?.show_quantity===false?'':quantity)+remove+'</div></div>';
    };
    const expanded=this.expandedShoppingLists.has(store);
    const limit=4;
    const hasLimit=this.cardSizePreset==='small'&&this.foldStyle==='standard';
    let visible=0;
    const rows=keys.map(key=>{
      const group=groups.get(key);
      if(!group?.length) return '';
      const entries=hasLimit&&!expanded?group.slice(0,limit-visible):group;
      if(!entries.length) return '';
      visible+=entries.length;
      const style=Object.hasOwn(SHOPPING_CATEGORY_ICONS,key)?key:'other';
      return '<section><h2 class="sm-cat" data-category="'+style+'">'+icon(SHOPPING_CATEGORY_ICONS[style])+'<span>'+esc(this.shoppingCategoryLabel(key))+'</span></h2>'+entries.map(renderRow).join('')+'</section>';
    }).join('');
    const pl=this.language==='pl';
    const moreLabel=expanded?(pl?'Pokaż mniej':'Show fewer'):(pl?'Pokaż wszystkie':'Show all')+' ('+pending.length+')';
    const showMore=hasLimit&&pending.length>limit?'<button class="btn sm-rows-toggle" type="button" data-do="compact-show-all" data-key="list" aria-expanded="'+expanded+'">'+moreLabel+'</button>':'';
    const previous=host.querySelector('#sm-compact-rows details');
    if(previous) this.compactShowDone=previous.open;
    const done=completed.map(item=>renderRow({item,...this.compactProduct(item.name,item.product,store)})).join('');
    host.querySelector('#sm-shopping-count').textContent=pending.length;
    const active=this.shadowRoot.activeElement;
    const focusTarget=focus || (active?.dataset.key && container.contains(active) ? [active.dataset.do,active.dataset.key] : null);
    const ready=store || this.hasList;
    const clear=!store && this.hasList && !this.listFailed && items.some(item=>item.uid)?'<div class="sm-main-clear"><button class="btn" type="button" data-do="compact-clear-main"'+(this.saving?' disabled':'')+'>'+icon('mdi:trash-can-outline')+copy.clearMain+'</button></div>':'';
    const markup=(rows||'<p class="empty">'+(ready?(this.listFailed&&!store?this.t(48):copy.empty):this.listFailed?this.t(48):copy.load)+'</p>')+showMore+(done?'<details class="sm-completed"'+(this.compactShowDone?' open':'')+'><summary>'+copy.done+' ('+completed.length+')</summary>'+done+'</details>':'')+clear;
    const redraw=this.compactRowsRender?.container!==container||this.compactRowsRender.markup!==markup;
    if(redraw) {
      container.innerHTML=markup;
      this.compactRowsRender={container,markup};
      this.hydrateCompactPhotos(container);
    }
    if(focusTarget&&(redraw||focus)) {
      const [action,key]=focusTarget;
      const buttons=[...container.querySelectorAll('button[data-do]')].filter(button=>button.dataset.key===key&&!button.disabled);
      const control=buttons.find(button=>button.dataset.do===action);
      const toggle=buttons.find(button=>button.dataset.do==='compact-qty-toggle');
      (control?.checkVisibility?.()?control:toggle?.checkVisibility?.()?toggle:host.querySelector('input[name=product]'))?.focus({preventScroll:true});
    }
    const status=host.querySelector('.sm-shopping-status');
    status.replaceChildren();
    if(this.compactNotice) {
      if(this.compactNotice===this.t(31)) status.innerHTML=icon('mdi:check-circle-outline');
      status.append(this.compactNotice);
    }
    if(this.lastStoreRemoval?.store===store && store) status.append(this.button(copy.undo,'compact-undo'));
    if(this.foldStyle==='mini') {
      const entries=keys.flatMap(key=>groups.get(key)||[]);
      this.paintMiniPreview(store,entries,Boolean(store||this.hasList&&!this.listFailed));
    } else if(this.foldStyle!=='standard') {
      if(this.foldStore!==store) this.foldPage=0;
      this.foldStore=store;
      this.foldItems=keys.flatMap(key=>(groups.get(key)||[]).map(entry=>({...entry,category:key})));
      this.paintFoldPreview();
      this.scheduleFoldRotation();
    }
    this.restoreShoppingPosition(container,position);
  }
  shoppingSuggestions(value) {
    return strictShoppingSuggestions(value,this.language,this.products);
  }
  paintShoppingSuggestions(input) {
    const list=this.main.querySelector('#sm-product-suggestions');
    if(!list) return;
    const suggestions=this.shoppingSuggestions(input.value);
    list.innerHTML=suggestions.map(({name,product,category},index)=>{
      const label=category || this.compactCategory(name,product);
      return '<button type="button" id="sm-suggestion-'+index+'" role="option" aria-selected="false" tabindex="-1" data-do="compact-suggestion" data-key="'+esc(name)+'"><span>'+esc(name)+'</span>'+(label?'<small>'+esc(this.shoppingCategoryLabel(label))+'</small>':'')+'</button>';
    }).join('');
    input.removeAttribute('aria-activedescendant');
    list.hidden=!suggestions.length;
    input.setAttribute('aria-expanded',String(!list.hidden));
  }
  closeShoppingSuggestions(input) {
    const list=this.main.querySelector('#sm-product-suggestions');
    if(list) list.hidden=true;
    input.removeAttribute('aria-activedescendant');
    input.setAttribute('aria-expanded','false');
  }
  chooseShoppingSuggestion(name) {
    const input=this.main.querySelector('#sm-product-input');
    if(!input) return;
    input.value=name;
    this.syncCompactDraftProduct(input.form,true);
    this.closeShoppingSuggestions(input);
    input.focus({preventScroll:true});
  }
  syncCompactDraftProduct(form, confirmed=false) {
    const value=form.elements.product.value;
    const previous=form.dataset.selectedProduct;
    const pack=form.elements.variant;
    const known=SHOPPING_PRODUCTS_BY_NAME.get(words(value).join(' '));
    const sameProduct=previous&&(normalize(previous).trim()===normalize(value).trim()||
      (known&&known===SHOPPING_PRODUCTS_BY_NAME.get(words(previous).join(' '))));
    const selectedVariant=sameProduct&&!pack.hidden?pack.value:undefined;
    this.paintCompactDraftPack(form,selectedVariant);
    if(confirmed||!pack.hidden) {
      form.dataset.selectedProduct=value;
      if(!sameProduct) form.dataset.quantity='1';
    } else {
      delete form.dataset.selectedProduct;
    }
    this.paintCompactDraftQuantity(form);
    this.paintCompactDraftShop(form);
  }
  paintCompactDraftShop(form, store=this.compactStore()) {
    const shop=form.elements.shop;
    const hasProduct=Boolean(form.elements.product.value.trim());
    shop.hidden=shop.disabled=!hasProduct||Boolean(store)||!showShoppingItemStore(this.cardOptions)||shop.options.length<2;
    if(!hasProduct) shop.value='';
  }
  paintCompactDraftQuantity(form) {
    const controls=form.querySelector('.sm-add-qty');
    const selected=form.dataset.selectedProduct;
    controls.hidden=!selected || selected!==form.elements.product.value;
    if(controls.hidden) { delete form.dataset.quantity; return; }
    const quantity=Number(form.dataset.quantity || 1);
    controls.querySelector('.sm-count').textContent='×'+quantity;
    controls.querySelector('[data-do=compact-draft-qty-up]').disabled=quantity>=100;
    controls.querySelector('[data-do=compact-draft-qty-down]').disabled=quantity<=1;
  }
  paintCompactDraftPack(form, selectedVariant) {
    const pack=form.elements.variant;
    const name=form.elements.product.value.trim();
    const {options,preferred}=name?shoppingPackChoices(name,this.findShoppingProduct(name),this.language):{options:[]};
    pack.hidden=pack.disabled=!options.length;
    const value=selectedVariant===''||options.some(option=>option.id===selectedVariant)?selectedVariant:preferred;
    pack.innerHTML=options.length?this.options([{id:'',name:this.language==='pl'?'Rozmiar':'Pack size'},...options],value):'';
  }
  changeCompactDraftQuantity(step) {
    if(this.saving||this.updatingStores) return;
    const form=this.main.querySelector('#sm-quick-add');
    if(!form?.dataset.selectedProduct||form.dataset.selectedProduct!==form.elements.product.value) return;
    const quantity=Math.max(1,Math.min(100,Number(form.dataset.quantity || 1)+step));
    form.dataset.quantity=String(quantity);
    this.paintCompactDraftQuantity(form);
  }
  handleShoppingSuggestionKey(event) {
    const input=event.target;
    if(input.id!=='sm-product-input'||event.isComposing) return;
    const list=this.main.querySelector('#sm-product-suggestions');
    if(!list) return;
    if(event.key==='Escape') {
      if(!list.hidden) { event.preventDefault(); this.closeShoppingSuggestions(input); }
      return;
    }
    if(list.hidden && event.key==='ArrowDown') this.paintShoppingSuggestions(input);
    if(list.hidden) return;
    const options=[...list.querySelectorAll('[role=option]')];
    const current=options.findIndex(option=>option.getAttribute('aria-selected')==='true');
    if(event.key==='Enter' && current>=0) {
      event.preventDefault();
      this.chooseShoppingSuggestion(options[current].dataset.key);
      return;
    }
    if(event.key!=='ArrowDown' && event.key!=='ArrowUp') return;
    event.preventDefault();
    const next=event.key==='ArrowDown'?Math.min(current+1,options.length-1):Math.max(current-1,0);
    options[current]?.setAttribute('aria-selected','false');
    options[next].setAttribute('aria-selected','true');
    input.setAttribute('aria-activedescendant',options[next].id);
  }
  openCompactMainClear() {
    if(this.page!=='shopping'||this.compactStore()||this.dialog.open||!this.hasList||this.listFailed) return;
    const snapshot=mainListClearSnapshot(this.items);
    if(!matchMainListClearSnapshot(snapshot,this.items)) return;
    const items=this.compactItems('');
    const review=(label,rows)=>rows.length?'<section><h3>'+label+' ('+rows.length+')</h3><ul>'+rows.map(item=>{
      const {product,packaged}=this.compactProduct(item.name);
      const name=shoppingProductDisplayName(item.name,this.language,product,packaged);
      return '<li><span>'+esc(name)+'</span><span>×'+esc(item.quantity || 1)+'</span></li>';
    }).join('')+'</ul></section>':'';
    const pending=this.language==='pl'?'Do kupienia':'Still to buy';
    const copy=this.compactCopy;
    this.dialog.removeAttribute('aria-label');
    this.dialog.setAttribute('aria-labelledby','sm-clear-main-title');
    this.dialog.innerHTML='<h2 id="sm-clear-main-title">'+copy.clearMain+'</h2><form id="sm-clear-main"><p>'+copy.clearDetails+'</p><p>'+copy.clearCount+' <strong>'+items.length+'</strong></p><div class="sm-clear-review" role="region" aria-label="'+copy.clearCount+'" tabindex="0">'+review(pending,items.filter(item=>!item.done))+review(copy.done,items.filter(item=>item.done))+'</div><p role="status"></p><div class="actions"><button class="btn" type="button" data-do="cancel" autofocus>'+copy.cancel+'</button><button class="btn primary" type="submit">'+copy.clearAll+'</button></div></form>';
    this.dialog.querySelector('#sm-clear-main').dataset.items=JSON.stringify(snapshot);
    this.dialog.showModal();
  }
  async clearCompactMain(form) {
    if(this.page!=='shopping'||this.compactStore()||this.saving||!this._hass||!this.todoListId) return;
    const entityId=this.todoListId;
    const copy=this.compactCopy;
    const status=form.querySelector('[role=status]');
    const submit=form.querySelector('button[type=submit]');
    const confirmed=JSON.parse(form.dataset.items);
    this.saving=true;
    submit.disabled=true;
    status.textContent='';
    try {
      const response=await this._hass.callWS({type:'todo/item/list',entity_id:entityId});
      if(!form.isConnected||!this.dialog.open||this.todoListId!==entityId) return;
      const ids=matchMainListClearSnapshot(confirmed,response.items);
      if(!ids) {
        status.textContent=copy.clearChanged;
        await this.refresh();
        return;
      }
      await this._hass.callService('todo','remove_item',{entity_id:entityId,item:ids});
      const removed=new Set(ids);
      this.items=this.items.filter(item=>!removed.has(item.uid));
      if(this.compactProgressBaselines) this.compactResetRound(entityId,[]);
      this.compactUndoBought=null;
      this.expandedShoppingLists.delete('');
      this.compactNotice=copy.mainCleared;
      this.dialog.close();
      this.main.querySelector('#sm-product-input')?.focus({preventScroll:true});
      await this.refresh();
    } catch {
      status.textContent=copy.clearFailed;
      await this.refresh();
    } finally {
      this.saving=false;
      submit.disabled=false;
      this.paintCompactShopping();
    }
  }
  openCompactListForm() {
    if(this.dialog.open) return;
    const copy=this.compactCopy;
    this.dialog.removeAttribute('aria-label');
    this.dialog.setAttribute('aria-labelledby','sm-new-list-title');
    this.dialog.innerHTML='<h2 id="sm-new-list-title">'+copy.newList+'</h2><form id="sm-create-list"><label>'+copy.listName+'<input name="name" maxlength="200" required autofocus></label><p id="sm-create-list-status" role="status"></p><div class="actions">'+this.button(copy.cancel,'cancel')+'<button class="btn primary" type="submit">'+copy.newList+'</button></div></form>';
    this.dialog.showModal();
  }
  async createCompactList(form) {
    const copy=this.compactCopy;
    const name=form.elements.name.value.trim();
    const status=form.querySelector('#sm-create-list-status');
    if(!name) { form.elements.name.focus(); return; }
    const previous=Object.values(this.storeLists?.stores || {}).filter(list=>list.custom===true);
    if([copy.shared,...previous.map(list=>list.name)].some(label=>label.toLocaleLowerCase()===name.toLocaleLowerCase())) {
      status.textContent=copy.listExists;
      form.elements.name.focus();
      return;
    }
    const submit=form.querySelector('button[type=submit]');
    if(submit.disabled) return;
    submit.disabled=true;
    status.textContent='';
    try {
      const created=await this.updateStoreList('list_add',{name});
      if(!created?.id) { status.textContent=copy.listFailed; return; }
      if(!form.isConnected || !this.dialog.open || this.page!=='shopping') return;
      this.selectedStore=created.id;
      this.compactNotice='';
      this.dialog.close();
      this.paintCompactShopping();
      this.main.querySelector('#store-filter')?.focus({preventScroll:true});
    } finally {
      submit.disabled=false;
    }
  }
  openCompactListRemoval() {
    const store=this.compactStore();
    if(!store || this.dialog.open) return;
    const copy=this.compactCopy;
    const name=esc(this.storeLists.stores[store].name);
    this.dialog.removeAttribute('aria-label');
    this.dialog.setAttribute('aria-labelledby','sm-delete-list-title');
    this.dialog.innerHTML='<h2 id="sm-delete-list-title">'+copy.deleteList+' · '+name+'</h2><form id="sm-remove-list" data-list="'+esc(store)+'"><p>'+copy.deleteDetails+'</p><p role="status"></p><div class="actions"><button class="btn" type="button" data-do="cancel" autofocus>'+copy.cancel+'</button><button class="btn primary" type="submit">'+copy.deleteList+'</button></div></form>';
    this.dialog.showModal();
  }
  async removeCompactList(form) {
    const store=form.dataset.list;
    const submit=form.querySelector('button[type=submit]');
    if(submit.disabled) return;
    submit.disabled=true;
    try {
      if(!await this.updateStoreList('list_remove',{store})) {
        form.querySelector('[role=status]').textContent=this.compactCopy.deleteFailed;
        return;
      }
      this.expandedShoppingLists.delete(store);
      if(this.selectedStore===store) this.selectedStore='';
      if(form.isConnected) this.dialog.close();
      this.paintCompactShopping();
      this.main.querySelector('#store-filter')?.focus({preventScroll:true});
    } finally {
      submit.disabled=false;
    }
  }
  async compactAdd(form) {
    const input=form.elements.product;
    const value=input.value.trim();
    if(!value||this.saving||this.updatingStores||!this._hass) return;
    this.closeShoppingSuggestions(input);
    const parsed=this.parseItem({summary:value});
    const name=parsed.name;
    const selected=form.dataset.selectedProduct===input.value;
    const quantity=selected ? Number(form.dataset.quantity || 1) : parsed.quantity || 1;
    const variant=selected&&!form.elements.variant.disabled?form.elements.variant.value:'';
    const pack=variant?{variant}:{};
    const store=this.compactStore();
    const chosenShop=form.elements.shop.value;
    const shop=!store&&showShoppingItemStore(this.cardOptions)&&shoppingItemStores(this.cardOptions).includes(chosenShop)?chosenShop:'';
    const {product,packaged}=this.compactProduct(name,undefined,store);
    const category=this.compactCategory(name,product,packaged);
    const submit=form.querySelector('[type=submit]');
    submit.disabled=true;
    this.compactNotice='';
    try {
      if(store) {
        const ok=await this.updateStoreList('item_add',{store,name,product:product?.id || '',category,quantity:Math.min(quantity,100),...pack});
        if(!ok) throw new Error('Store item could not be added');
      } else {
        this.saving=true;
        await this._hass.callService('shopmate','add_to_list',{product_name:String(product?.id || name).replaceAll(' - ',' – '),quantity:Math.min(quantity,100),shop,...pack,...shoppingMergeOptions(name)});
        await this.refresh();
      }
      const current=this.main.querySelector('#sm-quick-add input');
      if(current && current.value.trim()===value) {
        current.value='';
        delete current.form.dataset.selectedProduct;
        this.paintCompactDraftQuantity(current.form);
        this.paintCompactDraftPack(current.form);
        if(current.form.elements.shop.value===chosenShop) current.form.elements.shop.value='';
      }
      this.compactNotice=this.t(31);
    } catch { this.compactNotice=this.t(29); }
    finally {
      this.saving=false;
      submit.disabled=false;
      this.paintCompactShopping();
      const status=this.main.querySelector('.sm-shopping-status');
      if(status && this.compactNotice===this.t(31)) this.playAppearanceEffect(status);
    }
  }
  async compactAction(action, key) {
    if(action==='compact-suggestion') { this.chooseShoppingSuggestion(key); return; }
    if(action==='compact-draft-qty-up'||action==='compact-draft-qty-down') {
      this.changeCompactDraftQuantity(action==='compact-draft-qty-up'?1:-1);
      return;
    }
    if(action==='compact-fold-open'||action==='compact-fold-close') { this.setFoldOpen(action==='compact-fold-open'); return; }
    if(action==='compact-fold-prev'||action==='compact-fold-next') {
      this.changeFoldPage(action==='compact-fold-next'?1:-1);
      return;
    }
    if(action==='compact-fold-pause') {
      this.foldPaused=!this.foldPaused;
      const menu=this.root.querySelector('.sm-fold-menu');
      menu.open=false;
      menu.querySelector('summary').focus({preventScroll:true});
      this.paintFoldPreview();
      this.scheduleFoldRotation();
      return;
    }
    if(action==='compact-new-list') { this.openCompactListForm(); return; }
    if(action==='compact-delete-list') { this.openCompactListRemoval(); return; }
    if(action==='compact-clear-main') { if(!this.saving) this.openCompactMainClear(); return; }
    const store=this.compactStore();
    if(action==='compact-show-all') {
      if(this.expandedShoppingLists.has(store)) this.expandedShoppingLists.delete(store);
      else this.expandedShoppingLists.add(store);
      this.paintCompactShopping(['compact-show-all',key]);
      return;
    }
    if(this.saving||this.updatingStores) return;
    const shared=this.items.find(item=>item.uid===key);
    const item=store ? this.storeLists.stores[store].items[key] : shared;
    const copy=this.compactCopy;
    if(action==='compact-progress-reset' && this.compactProgressBaselines) {
      const scope=store?'store:'+store:this.todoListId;
      this.compactResetRound(scope,this.compactItems(store).filter(item=>item.done));
      this.paintCompactShopping();
      this.main.querySelector('#sm-quick-add input')?.focus({preventScroll:true});
      return;
    }
    if(action==='compact-progress-undo' && !store && this.compactUndoBought) {
      const last=this.items.find(entry=>entry.uid===this.compactUndoBought&&entry.status==='completed');
      if(last) {
        await this.save('todo','update_item',{entity_id:this.todoListId,item:last.uid,status:'needs_action'});
        if(this.items.some(entry=>entry.uid===last.uid&&entry.status!=='completed')) this.compactUndoBought=null;
      }
      this.paintCompactShopping();
      return;
    }
    if(action==='compact-undo' && this.lastStoreRemoval?.store===store && store) {
      if(await this.updateStoreList('restore',this.lastStoreRemoval)) { this.lastStoreRemoval=null; this.compactNotice=this.t(31); }
      this.paintCompactShopping();
      return;
    }
    if(action==='compact-catalogue' && this.compactStoreKey(store)) {
      this.compactCatalogueStore=this.compactStoreKey(store);
      this.page='products';
      this.render();
      const catalogue=this.main.querySelector('#packaged-products');
      catalogue?.scrollIntoView({block:'start'});
      catalogue?.querySelector('#pack-search')?.focus({preventScroll:true});
      return;
    }
    if(!item) return;
    if(action==='compact-qty-toggle') {
      const open=this.compactQuantity?.store===store&&this.compactQuantity.key===key;
      this.compactQuantity=open?null:{store,key};
      this.paintCompactShopping();
      return;
    }
    if(action==='compact-preview') { this.openCompactPreview(store?item:this.parseItem(item),store); return; }
    if(action==='compact-edit') {
      if(store) this.openForm(this.t(15),this.field('name',35,item.name,true)+this.quantity(item.quantity)+this.compactPackField(item.name,item.variant,this.compactProduct(item.name,item.product,store).product),{action:'store-edit',store,item:key});
      else this.openEdit(item,true);
      return;
    }
    if(action==='compact-qty-up'||action==='compact-qty-down') {
      if(store?item.bought:item.status==='completed') return;
      const delta=action==='compact-qty-up'?1:-1;
      if(store) {
        if(!await this.updateStoreList('item_quantity',{store,item:key,delta})) {
          this.compactNotice=this.t(29);
          this.paintCompactShopping();
        }
      } else {
        await this.save('shopmate','change_quantity',{item:key,delta});
      }
      return;
    }
    if(action==='compact-remove') {
      if(!(this.cardShowRemove ?? this.settings.showRemove)) return;
      this.openForm(this.t(16),'<p>'+esc(store?item.name:this.parseItem(item).name)+'</p>',store?{action:'store-remove',store,item:key}:{action:'remove',item},this.t(16));
      return;
    }
    if(action==='compact-check') {
      const wasFolded=this.foldShowsPreview;
      let checked;
      if(store) {
        if(item.bought) return;
        checked=Boolean(await this.updateStoreList('bought',{store,item:key}));
        if(!checked) this.compactNotice=this.t(29);
      } else {
        const checking=item.status!=='completed';
        if(checking) this.compactUndoBought=key;
        const saved=await this.save('todo','update_item',{entity_id:this.todoListId,item:key,status:checking?'completed':'needs_action'});
        checked=saved&&checking;
      }
      this.paintCompactShopping();
      if(checked&&wasFolded&&this.foldStyle!=='mini'&&this.foldShowsPreview&&this.foldStore===store&&this.foldAllowsMotion) {
        this.foldBrandAnimation?.cancel();
        this.foldBrandAnimation=this.root.querySelector('.sm-brand-symbol').animate([
          {transform:'none'},
          {transform:'scale(1.1) rotate(-7deg)',offset:.38},
          {transform:'scale(1.04) rotate(4deg)',offset:.68},
          {transform:'none'}
        ],{duration:360,easing:'ease-out'});
      }
      this.playAppearanceEffect(this.main.querySelector('#sm-shopping-count'));
    }
  }

  get storeCopy() {
    return this.language === 'pl' ? {
      title:'Listy sklep\u00f3w', all:'Wszystkie sklepy', default:'Domy\u015blny sklep', legacy:'Wsp\u00f3lna lista Home Assistant',
      newStore:'Nazwa sklepu', addStore:'Dodaj sklep', newItem:'Nazwa produktu', addItem:'Dodaj do sklepu',
      choose:'Wybierz sklep', move:'Przenie\u015b', moved:'Przeniesiono', saved:'Zapisano', failed:'Nie uda\u0142o si\u0119 zapisa\u0107. Od\u015bwie\u017cam listy.',
      favorite:'Najcz\u0119\u015bciej kupujesz w', noItems:'Brak pozycji', remove:'Usu\u0144',
    } : {
      title:'Store lists', all:'All stores', default:'Default store', legacy:'Shared Home Assistant list',
      newStore:'Store name', addStore:'Add store', newItem:'Product name', addItem:'Add to store',
      choose:'Choose a store', move:'Move', moved:'Moved', saved:'Saved', failed:'Could not save. Refreshing lists.',
      favorite:'Usually bought at', noItems:'No items', remove:'Remove',
    };
  }
  async loadStoreLists() {
    if (!this._hass?.callWS || this.loadingStores || this.updatingStores) return;
    this.loadingStores = true;
    try {
      const data = await this._hass.callWS({type:'shopmate/store_lists/get'});
      const changed = this.storeLists?.revision !== data.revision;
      if (!this.storeLists || data.revision >= this.storeLists.revision) this.storeLists = data;
      if (changed) { this.renderStoreResults(); this.renderInventoryItems(); if(this.page==='home'||this.page==='smart')this.renderView(); }
    } catch { this.storeProblem = true; }
    finally { this.loadingStores = false; }
    if (this.storeSyncPending) {
      this.storeSyncPending = false;
      void this.loadStoreLists();
    }
  }
  showPurchaseConfirmation(store='', storeId='') {
    const pl = this.language === 'pl';
    this.root.querySelector('.appearance-purchase')?.remove();
    const notice = document.createElement('div');
    notice.className = 'appearance-preview appearance-purchase';
    const message = document.createElement('span');
    message.setAttribute('role','status');
    message.textContent = store ? (pl ? 'Dodano do listy: ' : 'Added to list: ') + store : (pl ? 'Dodano do wspólnej listy zakupów.' : 'Added to the shared shopping list.');
    const link = document.createElement('button');
    link.type = 'button';
    link.className = 'btn';
    link.textContent = pl ? 'Przejdź do listy' : 'Open shopping list';
    const custom=!storeId || this.storeLists?.stores?.[storeId]?.custom===true;
    link.addEventListener('click',()=>{notice.remove();this.selectedStore=storeId;this.page=custom?'shopping':'stores';this.render()});
    notice.append(message);
    if(custom || this.cardTabs.includes('stores')) notice.append(document.createTextNode(' '),link);
    this.root.querySelector('header').after(notice);
    this.playAppearanceEffect(notice);
    setTimeout(()=>notice.remove(),10000);
  }
  async updateStoreList(action, data) {
    if (this.updatingStores) return false;
    if (action==='item_add') data={...data,...shoppingMergeOptions(data.name)};
    this.updatingStores = true;
    try {
      const response = await this._hass.callWS({type:'shopmate/store_lists/update',action,data});
      this.storeLists = response.data;
      this.notifyRelatedChange('stores');
      this.storeNotice = action === 'move' ? this.storeCopy.moved : this.storeCopy.saved;
      this.renderStoreResults();
      if (action === 'item_add' && !this.main.querySelector('.sm-compact form :disabled')) {
        const selected = this.dialog.querySelector('select[name=list]')?.selectedOptions[0];
        this.showPurchaseConfirmation(selected?.value === data.store ? selected.textContent : this.storeLists.stores[data.store]?.name, data.store);
      }
      return response;
    } catch {
      this.storeNotice = this.storeCopy.failed;
      this.renderStoreResults();
      return false;
    } finally {
      this.updatingStores = false;
      void this.loadStoreLists();
    }
  }
  storeOptions(empty, selected = '', except = '') {
    const stores = Object.entries(this.storeLists?.stores || {}).filter(([id]) => id !== except);
    return this.options([{id:'',name:empty},...stores.map(([id,store])=>({id,name:store.name}))],selected);
  }
  renderStorePanel() {
    const area = this.main.querySelector('#store-panel');
    if (!area) return;
    const copy = this.storeCopy;
    const settings = this.page === 'stores' ? '<form id="create-store" class="filters"><input name="name" required maxlength="200" aria-label="'+copy.newStore+'" placeholder="'+copy.newStore+'"><button class="btn primary">'+copy.addStore+'</button></form><label>'+copy.default+' <select id="default-store"></select></label>' : '';
    area.innerHTML = '<h2>'+copy.title+'</h2>'+settings+'<div class="filters"><select id="store-filter" aria-label="'+copy.all+'"></select></div><form id="create-store-item" class="filters"><input name="name" required maxlength="200" aria-label="'+copy.newItem+'" placeholder="'+copy.newItem+'"><select name="store" required aria-label="'+copy.choose+'"></select><button class="btn primary">'+copy.addItem+'</button></form><p id="store-status" role="status" class="notice"></p><div id="store-results"></div>';
    area.addEventListener('submit',async event => {
      event.preventDefault(); event.stopPropagation();
      const form = event.target;
      const fields = new FormData(form);
      const name = fields.get('name');
      const addStore = form.id === 'create-store';
      const product = this.findProduct(name);
      const data = addStore ? {name} : {name:product?.name || name,store:fields.get('store'),product:product?.id || '',category:product?.category || '',quantity:1};
      if (await this.updateStoreList(addStore?'store_add':'item_add',data)) form.elements.name.value = '';
    });
    area.addEventListener('change',event => {
      const input = event.target;
      if (input.id === 'store-filter') { this.selectedStore = input.value; this.renderStoreResults(); }
      if (input.id === 'default-store') void this.updateStoreList('default',{store:input.value});
    });
    area.addEventListener('click',async event => {
      const button = event.target.closest('button[data-store-action]');
      if (!button) return;
      const {storeAction,store,item} = button.dataset;
      if (storeAction === 'item_edit') {
        const existing = this.storeLists?.stores[store]?.items[item];
        if (!existing || existing.bought) return;
        const fields = this.field('name',35,existing.name,true)+this.quantity(existing.quantity)+this.field('variant',19,existing.variant || '');
        this.openForm(this.t(15),fields,{action:'store-edit',store,item});
        return;
      }
      if (storeAction === 'remove') {
        const product = this.storeLists?.stores[store]?.items[item];
        if (!product) return;
        this.openForm(copy.remove,'<p>'+esc(product.name)+'</p>',{action:'store-remove',store,item},copy.remove);
        return;
      }
      const destination = button.parentElement.querySelector('select')?.value;
      if (storeAction === 'move' && !destination) return;
      await this.updateStoreList(storeAction,{store,item,...(destination?{destination}:{})});
    });
    this.renderStoreResults();
    void this.loadStoreLists();
  }
  renderStoreResults() {
    const area = this.main.querySelector('#store-panel');
    if (!area) { this.paintCompactShopping(); return; }
    const copy = this.storeCopy;
    const state = this.storeLists;
    const status = area.querySelector('#store-status');
    status.textContent = this.storeNotice || '';
    if (this.lastStoreRemoval) {
      const undo = document.createElement('button');
      undo.type = 'button'; undo.className = 'btn'; undo.textContent = this.language === 'pl' ? 'Cofnij' : 'Undo';
      undo.addEventListener('click',async () => { const removal = this.lastStoreRemoval; this.lastStoreRemoval = null; await this.updateStoreList('restore',removal); });
      status.append(undo);
    }
    if (!state) return;
    const updateOptions = (element,markup) => { if (element && this.shadowRoot.activeElement !== element) element.innerHTML = markup; };
    const filter = area.querySelector('#store-filter');
    updateOptions(filter,this.storeOptions(copy.all,this.selectedStore || ''));
    updateOptions(area.querySelector('#default-store'),this.storeOptions(copy.legacy,state.default));
    const select = area.querySelector('#create-store-item select');
    updateOptions(select,this.storeOptions(copy.choose,select.value || this.selectedStore || state.default));
    const shared = this.main.querySelector('#sm-shared-list');
    if (shared) shared.hidden = Boolean(this.selectedStore);
    const content = area.querySelector('#store-results');
    const categories = this.categories;
    content.innerHTML = Object.entries(state.stores).filter(([id])=>!this.selectedStore || id===this.selectedStore).map(([id,store]) => {
      const entries = Object.entries(store.items);
      const group = ([,item]) => item.category || this.findProduct(item.name)?.category || '';
      const ordered = [...categories.map(category=>category.id),...new Set(entries.map(group).filter(key=>key && !categories.some(category=>category.id===key))),''];
      const control = (action,item,label) => '<button class="btn" type="button" data-store-action="'+action+'" data-store="'+esc(id)+'" data-item="'+esc(item)+'">'+esc(label)+'</button>';
      const items = ordered.map(key => {
        const matches = entries.filter(entry=>group(entry)===key);
        if (!matches.length) return '';
        return '<h3 class="group">'+esc(categories.find(category=>category.id===key)?.name || key || this.t(42))+'</h3>'+matches.map(([itemId,item])=>{
          const bought = item.bought ? '<small>'+this.t(7)+'</small>' : control('bought',itemId,this.t(7));
          const move = item.bought ? '' : '<select aria-label="'+copy.choose+'">'+this.storeOptions(copy.choose,'',id)+'</select>'+control('move',itemId,copy.move);
          return '<article class="row"><div class="body"><h3>'+esc(item.name)+'</h3><small>'+esc(item.quantity+' \u00d7 '+(item.variant || ''))+'</small></div><div class="actions">'+bought+(item.bought?'':control('item_edit',itemId,this.t(15)))+move+control('remove',itemId,copy.remove)+'</div></article>';
        }).join('');
      }).join('');
      return '<section><h2>'+esc(store.name)+' \u00b7 '+entries.filter(([,item])=>!item.bought).length+'</h2>'+(items || '<p class="empty">'+copy.noItems+'</p>')+'</section>';
    }).join('');
  }
  favoriteStore(product) {
    const counts = new Map();
    const learning = this.data.learning?.[product.id];
    for (const [store,count] of Object.entries(learning?.shops || {})) counts.set(store.toLowerCase(),Number(count)||0);
    for (const record of Object.values(this.storeLists?.purchases || {})) {
      if (record.product !== product.id && normalize(record.name) !== normalize(product.name)) continue;
      const key = record.store.toLowerCase();
      counts.set(key,(counts.get(key)||0)+1);
    }
    const peak = [...counts].sort((a,b)=>b[1]-a[1])[0]?.[0];
    return this.storeLists?.stores[peak]?.name || array(this.data.shops).find(store=>store.id===peak)?.name || peak;
  }
  stopEANCamera(message = '') {
    const session=this.eanCamera;
    if (!session) return;
    this.eanCamera=null;
    clearTimeout(session.timer);
    clearTimeout(session.startTimer);
    session.stream?.getTracks().forEach(track=>track.stop());
    session.video.srcObject=null;
    session.video.hidden=true;
    session.torch.hidden=true;
    session.start.hidden=false;
    session.stop.hidden=true;
    if(message) session.status.textContent=message;
  }
  wireEANScanner(host, lookup, status, options={}) {
    const pl=this.language==='pl';
    const text=pl ? {
      start:'Skanuj aparatem', stop:'Wy\u0142\u0105cz aparat', image:'Odczytaj kod ze zdj\u0119cia', torch:'Latarka',
      secure:'Aparat jest niedost\u0119pny. Otw\u00f3rz ShopMate przez HTTPS lub wpisz kod r\u0119cznie.',
      permission:'Brak dost\u0119pu do aparatu. Sprawd\u017a uprawnienia lub wpisz kod r\u0119cznie.',
      loading:'Oczekiwanie na dost\u0119p do aparatu\u2026', aiming:'Ustaw kod poziomo lub pionowo w \u015brodku kadru.',
      failed:'Nie znaleziono czytelnego kodu EAN na zdj\u0119ciu.', torchError:'Latarka jest niedost\u0119pna.',
    } : {
      start:'Scan with camera', stop:'Stop camera', image:'Read barcode from photo', torch:'Torch',
      secure:'Camera unavailable. Open ShopMate over HTTPS or type the code.',
      permission:'Camera unavailable. Check permission or type the code.',
      loading:'Waiting for camera access\u2026', aiming:'Centre the barcode horizontally or vertically in the frame.',
      failed:'No readable EAN barcode in this photo.', torchError:'Torch unavailable.',
    };
    if (options.decode) {
      text.failed=this.learnText('Nie odczytano kodu. Spróbuj wyraźniejszego zdjęcia lub wpisz dane ręcznie.','No code was read. Try a clearer photo or enter the code manually.');
      text.aiming=this.learnText('Umieść cały kod w kadrze. Możesz też wpisać go ręcznie.','Keep the entire code in view. You can also enter it manually.');
    }
    const area=document.createElement('div');
    area.className='scanner-controls';
    area.innerHTML='<div class="actions"><button type="button" class="btn" id="start-ean">'+icon('mdi:camera-outline')+text.start+'</button><button type="button" class="btn" id="stop-ean" hidden>'+text.stop+'</button><button type="button" class="btn" id="torch-ean" aria-pressed="false" hidden>'+icon('mdi:flashlight')+text.torch+'</button><label class="btn">'+icon('mdi:image-outline')+text.image+' <input type="file" accept="image/*" aria-label="'+text.image+'"></label></div><video muted playsinline hidden aria-label="'+text.aiming+'"></video>';
    lookup.after(area);
    const video=area.querySelector('video');
    const start=area.querySelector('#start-ean');
    const stop=area.querySelector('#stop-ean');
    const torch=area.querySelector('#torch-ean');
    const file=area.querySelector('input[type=file]');
    const canvas=document.createElement('canvas');
    const result=detected=>{
      const code=detected?.value, format=detected?.format;
      if(!host.isConnected || !code)return;
      this.stopEANCamera();
      if(options.onCode){ if(host.open)options.onCode(code,format);return; }
      lookup.elements.ean.value=code; lookup.requestSubmit();
    };
    let detectorPromise;
    const getDetector=()=>detectorPromise ||= (async()=>{
      try {
        const Detector=window.BarcodeDetector;
        const formats=(await Detector?.getSupportedFormats())?.filter(format=>(options.formats || ['ean_13','ean_8','upc_a']).includes(format));
        return formats?.length ? new Detector({formats}) : null;
      } catch { return null; }
    })();
    const detect=async(source)=>{
      if (options.decode) return options.decode(source);
      const detector=await getDetector();
      if(detector) {
        try {
          const codes=await detector.detect(source);
          const code=codes.find(item=>item.format==='code_128' ? options.onCode && /^[ -~]{1,64}$/.test(item.rawValue) : validEAN(item.rawValue));
          if(code) return {value:code.rawValue,format:code.format};
        } catch { /* The local decoder also works without the platform detector. */ }
      }
      const value=readEANFrame(source,canvas);
      return value?{value,format:'ean'}:null;
    };
    start.addEventListener('click',async()=>{
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) { status.textContent=text.secure; return; }
      this.stopEANCamera();
      const messages = pl ? {
        prompt:'Przegl\u0105darka nie odpowiedzia\u0142a na pro\u015bb\u0119 o aparat. Sprawd\u017a, czy czeka na zgod\u0119. Skaner zatrzymano.',
        granted:'Przegl\u0105darka ma zgod\u0119, ale nie uruchomi\u0142a obrazu. Sprawd\u017a dost\u0119p systemowy i inne aplikacje u\u017cywaj\u0105ce aparatu.',
        denied:'Przegl\u0105darka blokuje aparat dla tej witryny. Zmie\u0144 uprawnienie witryny lub wpisz kod r\u0119cznie.',
        absent:'Przegl\u0105darka nie znalaz\u0142a dost\u0119pnego aparatu.',
        busy:'Aparat jest zaj\u0119ty lub niedost\u0119pny dla przegl\u0105darki.',
        timeout:'Przegl\u0105darka nie udost\u0119pni\u0142a obrazu w ci\u0105gu 15 sekund. Skaner zatrzymano.',
      } : {
        prompt:'No response to the camera request. Check for a browser permission prompt. Scanner stopped.',
        granted:'Camera permission is granted, but the browser did not start video. Check system access and other apps using the camera.',
        denied:'Camera access is blocked for this site. Change the site permission or enter the code manually.',
        absent:'The browser did not find an available camera.',
        busy:'The camera is busy or unavailable to the browser.',
        timeout:'The browser did not provide video within 15 seconds. Scanner stopped.',
      };
      const session={video,start,stop,torch,status,on:false,permission:'unknown'};
      this.eanCamera=session;
      start.hidden=true; stop.hidden=false; status.textContent=text.loading;
      try {
        void navigator.permissions?.query({name:'camera'}).then(result=>{
          session.permission=result.state;
        }).catch(()=>{});
      } catch { /* Older browsers do not expose camera permission state. */ }
      session.startTimer=setTimeout(()=>{
        if(this.eanCamera!==session) return;
        const key=session.permission==='prompt' ? 'prompt' : session.permission==='denied' ? 'denied' : session.permission==='granted' ? 'granted' : 'timeout';
        this.stopEANCamera(messages[key]);
      },15000);
      try {
        const stream=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}}});
        if(this.eanCamera!==session || !host.isConnected) { stream.getTracks().forEach(track=>track.stop()); return; }
        session.stream=stream;
        session.track=stream.getVideoTracks()[0];
        session.track?.addEventListener('ended',()=>{ if(this.eanCamera===session)this.stopEANCamera(text.permission); },{once:true});
        video.srcObject=stream; video.hidden=false;
        await video.play();
        if(this.eanCamera!==session) return;
        clearTimeout(session.startTimer);
        torch.hidden=!session.track?.getCapabilities?.()?.torch;
        torch.setAttribute('aria-pressed','false');
        status.textContent=text.aiming;
        const tick=async()=>{
          if(this.eanCamera!==session) return;
          try {
            const code=video.readyState>=2 ? await detect(video) : '';
            if(this.eanCamera!==session) return;
            const identity=code?code.format+'|'+code.value:'';
            if(identity && identity===session.previous) { result(code); return; }
            session.previous=identity;
          } catch { session.previous=''; }
          if(this.eanCamera===session) session.timer=setTimeout(tick,180);
        };
        void tick();
      } catch (error) {
        if(this.eanCamera!==session) return;
        const key={NotAllowedError:'denied',SecurityError:'denied',NotFoundError:'absent',NotReadableError:'busy',AbortError:'busy'}[error?.name];
        this.stopEANCamera(messages[key] || text.permission);
      }
    });
    stop.addEventListener('click',()=>this.stopEANCamera(' '));
    torch.addEventListener('click',async()=>{
      const session=this.eanCamera;
      if(!session?.track) return;
      try {
        await session.track.applyConstraints({advanced:[{torch:!session.on}]});
        session.on=!session.on;
        torch.setAttribute('aria-pressed',String(session.on));
      } catch { status.textContent=text.torchError; }
    });
    file.addEventListener('change',async()=>{
      const photo=file.files?.[0];
      file.value='';
      if(!photo) return;
      this.stopEANCamera();
      if(photo.size>20*1024*1024) { status.textContent=text.failed; return; }
      const url=URL.createObjectURL(photo);
      try {
        const image=new Image(); image.src=url; await image.decode();
        const code=await detect(image);
        if(code) result(code); else status.textContent=text.failed;
      } catch { status.textContent=text.failed; }
      finally { URL.revokeObjectURL(url); }
    });
  }
  renderPackages() {
    const host = this.main.querySelector('#packaged-products');
    if (!host || !this._hass?.callWS) return;
    const pl = this.language === 'pl';
    const copy = pl ? {
      title:'Katalog opakowa\u0144', code:'Kod EAN', find:'Wyszukaj EAN', local:'Szukaj online w Open Food Facts',
      name:'Nazwa produktu', brand:'Marka', size:'Wielko\u015b\u0107 opakowania', aliases:'Inne nazwy (po przecinku)',
      save:'Zapisz w\u0142asny produkt', missing:'Nie znaleziono produktu.', offline:'Open Food Facts jest niedost\u0119pne. Mo\u017cesz zapisa\u0107 produkt r\u0119cznie.',
      error:'Nie uda\u0142o si\u0119 wykona\u0107 operacji.', cache:'Odczytano z pami\u0119ci podr\u0119cznej.', source:'Pobrano z Open Food Facts.',
      search:'Szukaj w katalogu opakowa\u0144', added:'Dodano do zakup\u00f3w.', invalid:'Sprawd\u017a kod EAN lub odczekaj kilka sekund.',
    } : {
      title:'Packaged products', code:'Barcode', find:'Look up barcode', local:'Search Open Food Facts online',
      name:'Product name', brand:'Brand', size:'Pack size', aliases:'Other names (comma separated)',
      save:'Save your own product', missing:'Product not found.', offline:'Open Food Facts is unavailable. You can save the product manually.',
      error:'The action failed.', cache:'Loaded from the local cache.', source:'Fetched from Open Food Facts.',
      search:'Search packaged products', added:'Added to the shopping list.', invalid:'Check the barcode or wait a few seconds.',
    };
    host.innerHTML = '<h2>'+copy.title+'</h2><form class="filters" id="ean-lookup"><label>'+copy.code+'<input name="ean" required inputmode="numeric" maxlength="13" pattern="[0-9]{8}|[0-9]{12,13}"></label><label><span><input name="local" type="checkbox"> '+copy.local+'</span></label><button class="btn primary">'+copy.find+'</button></form><p role="status" class="notice"></p><form id="ean-create" hidden><label>'+copy.name+'<input name="name" required maxlength="200"></label><label>'+copy.brand+'<input name="brand" maxlength="200"></label><label>'+copy.size+'<input name="quantity" maxlength="100"></label><label>'+copy.aliases+'<input name="aliases" maxlength="500"></label><button class="btn primary">'+copy.save+'</button></form><input type="search" id="pack-search" aria-label="'+copy.search+'" placeholder="'+copy.search+'"><div class="grid" id="pack-grid"></div>';
    const request = (type, data = {}) => this._hass.callWS({type:'shopmate/catalogue/'+type,...data});
    const lookup = host.querySelector('#ean-lookup');
    const create = host.querySelector('#ean-create');
    const status = host.querySelector('[role="status"]');
    const search = host.querySelector('#pack-search');
    const grid = host.querySelector('#pack-grid');
    this.wireEANScanner(host,lookup,status);
    this.packageImages ||= new Map();
    let products = [];
    let missing = '';
    let busy = false;
    const categoryLabels = pl ? {
      'dairy-eggs':'Nabiał i jajka', 'meat-fish':'Mięso i ryby', 'fruit-vegetables':'Owoce i warzywa', 'bakery':'Pieczywo', drinks:'Napoje', 'snacks-sweets':'Przekąski i słodycze', 'frozen-food':'Mrożonki', 'canned-packaged':'Konserwy i żywność pakowana', household:'Dom', 'personal-care':'Higiena osobista'
    } : {
      'dairy-eggs':'Dairy & Eggs', 'meat-fish':'Meat & Fish', 'fruit-vegetables':'Fruit & Vegetables', bakery:'Bakery', drinks:'Drinks', 'snacks-sweets':'Snacks & Sweets', 'frozen-food':'Frozen Food', 'canned-packaged':'Canned & Packaged Food', household:'Household', 'personal-care':'Personal Care'
    };
    const filter = (label, options) => {
      const select = document.createElement('select');
      select.setAttribute('aria-label', label);
      select.add(new Option(label, ''));
      for (const [key, name] of Object.entries(options)) select.add(new Option(name, key));
      select.addEventListener('change', () => render());
      grid.before(select);
      return select;
    };
    const shopFilter = filter(pl ? 'Wszystkie sklepy' : 'All Stores', {tesco:'Tesco', aldi:'Aldi UK', lidl:'Lidl UK'});
    shopFilter.value=this.compactCatalogueStore || '';
    this.compactCatalogueStore='';
    const categoryFilter = filter(pl ? 'Wszystkie kategorie' : 'All categories', categoryLabels);
    lookup.addEventListener('submit', () => {
      shopFilter.value = '';
      categoryFilter.value = '';
    }, {capture:true});
    const render = () => {
      if (!host.isConnected) return;
      const terms = words(search.value);
      const entries = products.filter(product => {
        if (shopFilter.value && !Object.hasOwn(product.store_observations || {}, shopFilter.value)) return false;
        if (categoryFilter.value && product.uk_catalogue_category !== categoryFilter.value) return false;
        const tokens = words([product.ean,product.name,product.brand,...Object.values(product.names || {}),...array(product.aliases),...array(product.categories)].join(' '));
        const aliases = {milk:'mleko', mleko:'milk', butter:'maslo', maslo:'butter', eggs:'jajka', jajka:'eggs', bread:'chleb', chleb:'bread', yoghurt:'jogurt', yogurt:'jogurt', jogurt:'yoghurt yogurt', pasta:'makaron', makaron:'pasta'};
        for (const token of [...tokens]) {
          if (Object.hasOwn(aliases, token)) tokens.push(...words(aliases[token]));
        }
        if (product.ean === '3017620422003') tokens.push(...words('krem orzechowy hazelnut spread'));
        return terms.every(term => Number.isFinite(matchScore(term,tokens)));
      });
      grid.innerHTML = entries.map(product => {
        const title = product.names?.[this.language] || product.name;
        const photo = this.cardPhotos && product.image ? '<img alt="'+esc(title)+'" data-image="'+esc(product.image)+'" decoding="async">' : '';
        const source = product.source === 'open_food_facts' ? '<a href="https://world.openfoodfacts.org/product/'+esc(product.ean)+'" target="_blank" rel="noopener noreferrer">Open Food Facts</a>' : '';
        return '<article class="tile"><div class="art">'+icon('mdi:barcode')+photo+'</div><div class="body"><h3>'+esc(title)+'</h3><small>'+esc([product.brand,product.quantity,product.ean].filter(Boolean).join(' \u00b7 '))+'</small>'+source+this.button(this.t(13),'add-package',product.ean,true)+this.button(this.invText.add,'stock-package',product.ean)+'</div></article>';
      }).join('');
      entries.forEach((product, index) => {
        const tile = grid.children[index];
        if (!tile) return;
        const art = tile.querySelector('.art');
        if (art) {
          const photo = art.querySelector('img');
          const labels = pl
            ? { missing: 'Brak zdjęcia', low: 'Zdjęcie niskiej jakości' }
            : { missing: 'No product image', low: 'Low quality product image' };
          const placeholder = document.createElement('ha-icon');
          placeholder.setAttribute('icon', 'mdi:package-variant-closed');
          placeholder.setAttribute('role', 'img');
          placeholder.style.cssText = 'grid-area:1/1;color:#65716d;--mdc-icon-size:32px';
          art.style.cssText = 'display:grid;place-items:center;width:100%;height:clamp(108px,18vw,168px);background:#f4f5f4;box-sizing:border-box';
          const setQuality = quality => {
            art.dataset.imageQuality = quality;
            if (photo) photo.style.visibility = quality === 'HIGH QUALITY' || quality === 'ACCEPTABLE' ? 'visible' : 'hidden';
            placeholder.hidden = photo?.style.visibility === 'visible';
            placeholder.setAttribute('aria-label', quality === 'LOW QUALITY' ? labels.low : labels.missing);
          };
          art.replaceChildren(...(photo ? [photo, placeholder] : [placeholder]));
          setQuality('MISSING');
          if (photo) {
            photo.style.cssText = 'grid-area:1/1;position:static;visibility:hidden;width:100%;height:100%;min-width:0;min-height:0;padding:8px;box-sizing:border-box;object-fit:contain;object-position:center';
            const assess = () => {
              const width = photo.naturalWidth;
              const height = photo.naturalHeight; if (width && height) { photo.title = width + ' × ' + height; placeholder.title = photo.title; }
              if (!width || !height) return setQuality('MISSING');
              const ratio = Math.max(width, height) / Math.min(width, height);
              if (ratio > 4 || Math.min(width, height) < 250 || Math.max(width, height) < 400) return setQuality('LOW QUALITY');
              const review = product.image_review;
              if (review?.status === 'LOW QUALITY') return setQuality('LOW QUALITY');
              const reviewed = review?.ean === product.ean && review?.url === photo.getAttribute('src');
              setQuality(reviewed && review.status === 'HIGH QUALITY' && width >= 800 && height >= 800 ? 'HIGH QUALITY' : 'ACCEPTABLE');
            };
            photo.addEventListener('load', assess);
            photo.addEventListener('error', () => setQuality('MISSING'));
            if (photo.complete && photo.naturalWidth) assess();
          }
        }
        if (product.uk_catalogue_category) {
          const details = document.createElement('details');
          const summary = document.createElement('summary');
          summary.textContent = pl ? 'Szczegóły' : 'Details';
          const description = document.createElement('p');
          description.textContent = [categoryLabels[product.uk_catalogue_category], product.unit, product.verified_on].filter(Boolean).join(' · ');
          details.append(summary, description);
          tile.append(details);
        }
      });
      for (const photo of grid.querySelectorAll('img[data-image]')) {
        const observer = new IntersectionObserver(entries => {
          if (!entries.some(entry => entry.isIntersecting)) return;
          observer.disconnect();
          const name = photo.dataset.image;
          if (!this.packageImages.has(name)) {
            if (this.packageImages.size >= 32) this.packageImages.delete(this.packageImages.keys().next().value);
            this.packageImages.set(name,request('image',{name}).catch(error => { this.packageImages.delete(name); throw error; }));
          }
          void this.packageImages.get(name).then(({mime,base64}) => {
            if (['image/jpeg','image/png','image/webp'].includes(mime)) photo.src = 'data:'+mime+';base64,'+base64;
          }).catch(() => photo.remove());
        });
        observer.observe(photo);
      }
    };
    const refresh = async () => { products = await request('list'); this.compactPackages=array(products); render(); };
    search.addEventListener('input',render);
    lookup.addEventListener('submit',async event => {
      event.stopPropagation(); event.preventDefault();
      if (busy) return;
      busy = true; missing = ''; create.hidden = true; status.textContent = '';
      const ean = lookup.elements.ean.value.trim();
      try {
        const {product,lookup_source:source} = await request('lookup',{ean,online:lookup.elements.local.checked});
        if (product) {
          products = [...products.filter(item => item.ean !== product.ean),product];
          search.value = product.ean; render();
          status.textContent = source === 'cache' ? copy.cache : copy.source;
        } else { missing = ean; create.hidden = false; status.textContent = copy.missing; }
      } catch (error) {
        if (error?.code === 'invalid_catalogue_request') status.textContent = copy.invalid;
        else { missing = ean; create.hidden = false; status.textContent = copy.offline; }
      } finally { busy = false; }
    });
    create.addEventListener('submit',async event => {
      event.stopPropagation(); event.preventDefault();
      if (busy || !missing) return;
      busy = true;
      try {
        const fields = new FormData(create);
        await request('create',{ean:missing,name:fields.get('name'),brand:fields.get('brand'),quantity:fields.get('quantity'),aliases:fields.get('aliases').split(',').map(value => value.trim()).filter(Boolean).slice(0,25)});
        create.hidden = true; create.reset(); search.value = ''; status.textContent = '';
        await refresh();
      } catch { status.textContent = copy.error; }
      finally { busy = false; }
    });
    grid.addEventListener('click',async event => {
      const button = event.target.closest('button[data-do="add-package"],button[data-do="stock-package"]');
      if (!button) return;
      event.stopPropagation();
      const product = products.find(item => item.ean === button.dataset.key);
      if (!product) return;
      const title = product.names?.[this.language] || product.name;
      if(button.dataset.do==='stock-package') {
        await this.loadInventory();
        this.openInventoryForm(null,'',{id:'ean:'+product.ean,name:title,image:product.image || ''});
        return;
      }
      const known = this.findProduct(title);
      const variants = [...new Set([product.quantity,...array(known?.options || known?.pack_options).map(option=>option.name)].filter(Boolean))];
      const fields = '<label>'+this.t(19)+'<input name="variant" maxlength="200" list="shopmate-pack-variants" value="'+esc(product.quantity || '')+'"><datalist id="shopmate-pack-variants">'+variants.map(variant=>'<option value="'+esc(variant)+'"></option>').join('')+'</datalist></label>'+this.quantity(1)+
        '<label>'+this.storeCopy.title+'<select name="list">'+this.storeOptions(this.storeCopy.legacy,this.storeLists?.default)+'</select></label>';
      this.openForm(title,fields,{action:'package-add',product,known},this.t(13));
    });
    void refresh().catch(() => { status.textContent = copy.error; });
  }
  renderCatalogue() {
    const grid = this.main.querySelector('#catalogue');
    if (!grid) return;
    const terms = words(this.query).slice(0,12);
    this.searchIndex ||= this.products.map(product => ({product, tokens:words([product.name,product.original_name,product.category_name,...array(product.aliases),...array(product.options || product.pack_options).map(option => option.name)].join(' '))}));
    const matches = this.searchIndex.filter(({product}) => !this.category || product.category === this.category)
      .map(({product,tokens}) => ({product,score:terms.reduce((sum,term) => sum+matchScore(term,tokens),0)}))
      .filter(result => Number.isFinite(result.score)).sort((a,b) => a.score-b.score).map(result => result.product);
    grid.innerHTML = this.productGrid(matches);
  }
  render() {
    const shoppingPosition=this.page==='shopping'?this.captureShoppingPosition(this.main.querySelector('#sm-compact-rows')):null;
    const active = this.shadowRoot.activeElement;
    const wasSearching = active?.id === 'search';
    const selection = wasSearching ? [active.selectionStart,active.selectionEnd] : null;
    this.root.lang = this.language;
    const theme=this.cardOptions?.theme || this.settings.theme;
    const dark = theme === 'dark' || (theme === 'auto' && this._hass?.themes?.darkMode);
    this.root.classList.toggle('dark',Boolean(dark));
    this.root.classList.toggle('large',this.settings.size === 'large');
    const header=this.root.querySelector('header');
    const search=this.t(11);
    const tabs=this.cardTabs;
    const canSearch=tabs.includes('products');
    const brandIcon=dark?'dark_icon':'icon';
    const brandImage=new URL('../shopmate_brand/'+brandIcon+'.png',import.meta.url);
    const retinaImage=new URL('../shopmate_brand/'+brandIcon+'@2x.png',import.meta.url);
    header.innerHTML='<strong class="sm-brand"><span class="sm-brand-symbol" aria-hidden="true"><img class="sm-brand-icon" src="'+esc(brandImage.href)+'" srcset="'+esc(retinaImage.href)+' 2x" alt="" width="36" height="36">'+icon('mdi:cart-outline')+'</span><span class="sm-brand-name sm-brand-card-name">'+esc(this.title || 'ShopMate')+'</span><span class="sm-brand-name sm-brand-list-name"></span></strong>'+
      (canSearch?'<form class="sm-header-search" role="search">'+icon('mdi:magnify')+'<input type="search" aria-label="'+esc(search)+'" placeholder="'+esc(search)+'" value="'+esc(this.query)+'"></form>':'')+
      '<div class="actions">'+this.button(this.t(30),'refresh')+'</div>';
    const searchForm=header.querySelector('form');
    searchForm?.addEventListener('submit',event=>{
      event.preventDefault();event.stopPropagation();
      this.query=searchForm.querySelector('input').value;
      this.page='products';this.scannerContext=false;this.render();
      this.main.querySelector('#search')?.focus();
    });
    const nav=this.navigation;
    this.root.dataset.cardSize=this.cardSizePreset;
    this.root.dataset.foldStyle=this.foldStyle;
    const foldColor=this.cardOptions?.fold_color;
    this.root.dataset.foldColor=Object.hasOwn(SM_FOLD_COLORS,foldColor)?foldColor:'category';
    if(this.page==='shopping'&&this.foldStyle!=='standard') header.insertAdjacentHTML('beforeend',this.foldHeaderControls());
    if(this.cardSizePreset==='small') header.append(nav);
    else header.after(nav);
    nav.setAttribute('aria-label','ShopMate');
    nav.dataset.compactNav='';
    nav.hidden=tabs.length===1;
    nav.style.setProperty('--sm-nav-cols',String(Math.min(tabs.length,4)));
    this.root.dataset.onlyShopping=String(tabs.length===1);
    nav.innerHTML=tabs.map(page=>{
      const label=SM_TAB_LABELS[page][this.language==='pl'?0:1];
      return '<button type="button" data-do="navigate" data-key="'+page+'"'+(page===this.page?' aria-current="page"':'')+'>'+icon(ICONS[PAGES.indexOf(page)])+'<span>'+label+'</span></button>';
    }).join('');
    this.root.dataset.page = this.page;
    this.renderView(shoppingPosition);
    if (wasSearching) {
      const input = this.main.querySelector('#search');
      input?.focus();
      if (selection) input?.setSelectionRange(...selection);
    }
  }
  renderView(shoppingPosition=null) {
    const pl = this.language === 'pl';
    const draft=this.main.querySelector('#sm-quick-add input');
    const draftValue=draft?.value;
    const draftShop=draft?.form.elements.shop.value;
    const draftSelected=draft?.form.dataset.selectedProduct;
    const draftQuantity=draft?.form.dataset.quantity;
    const draftPack=draft?.form.elements.variant.hidden?undefined:draft?.form.elements.variant.value;
    const wasTyping=draft&&this.shadowRoot.activeElement===draft;
    const title = '<h1>'+(this.page==='more'?(pl?'Więcej':'More'):this.page==='inventory'?this.invText.title:this.page==='wallet'?this.walletText.title:this.page==='recipes'?(this.language==='pl'?'Przepisy':'Recipes'):this.t(PAGES.indexOf(this.page)))+'</h1>'+(this.layoutCopy[this.page]?'<p class="section-intro">'+esc(this.layoutCopy[this.page])+'</p>':'');
    let view;
    switch (this.page) {
      case 'more': {
        const labels = pl ? ['Start','Katalog','Sklepy','Historia zakupów','Przepisy','Ustawienia'] : ['Home','Catalogue','Stores','Purchase history','Recipes','Settings'];
        const links = ['home','products','stores','smart','recipes','settings'];
        view = title + '<div class="sm-shortcuts">' + links.map((page,index) => this.button(labels[index],'navigate',page)).join('') + this.button(this.layoutCopy.scan,'go-scanner') + '</div>';
        break;
      }
      case 'recipes':
        view=title+'<section id="recipes-panel"></section>';
        break;
      case 'wallet':
        view=title+'<section id="wallet"></section>';
        break;
      case 'inventory':
        view=title+'<section id="inventory-panel"></section>';
        break;
      case 'shopping': {
        const full=this.compactShopping();
        const preview=['rows','tiles'].includes(this.foldStyle)?this.foldPreviewMarkup():'';
        view=this.foldStyle==='standard'?full:preview+'<div id="sm-full-shopping" class="sm-full-shopping">'+full+'</div>';
        break;
      }
      case 'products':
        view = title+'<div class="filters"><input id="search" type="search" aria-label="'+this.t(11)+'" placeholder="'+this.t(11)+'" value="'+esc(this.query)+'"><select id="category" aria-label="'+this.t(12)+'">'+this.options([{id:'',name:this.t(12)},...this.categories],this.category)+'</select></div><div id="catalogue"></div><section id="packaged-products"></section>';
        break;
      case 'stores': {
        const shops = array(this.data.shops);
        view = title+'<div id="store-panel"></div>'+(shops.length ? shops.map(shop => '<article class="row">'+icon('mdi:store-outline')+'<h3>'+esc(shop.name || shop.id)+'</h3></article>').join('') : this.empty());
        break;
      }
      case 'smart':
        view = title+'<h2>'+this.t(9)+'</h2>'+this.productGrid(this.favorites.slice(0,8))+this.renderPurchaseCadence()+this.renderPurchaseHistory();
        break;
      case 'settings':
        view = title+'<div class="settings">'+this.select('language',this.t(23),[{id:'en',name:'English'},{id:'pl',name:'Polski'}],this.language)+
          this.select('theme',this.t(24),['auto','light','dark'].map((id,i)=>({id,name:this.t(25+i)})),this.settings.theme)+
          this.select('size',this.t(36),[{id:'compact',name:this.t(37)},{id:'large',name:this.t(38)}],this.settings.size)+
          '<label><span><input type="checkbox" name="photos"'+(this.settings.photos?' checked':'')+'> '+this.t(33)+'</span></label><label><span><input type="checkbox" name="showRemove"'+(this.settings.showRemove?' checked':'')+'> '+(pl?'Pokaż przyciski usuwania':'Show remove buttons')+'</span></label><label>'+esc(this.layoutCopy.preferences)+'<select id="settings-default-store">'+this.storeOptions(this.storeCopy.legacy,this.storeLists?.default)+'</select></label></div>'+this.homeLayoutSettings()+this.categorySettings()+this.renderAcademy();
        break;
      default:
        view=this.renderHomeOverview(title);
    }
    const missing = !this.sensor || ['unavailable','unknown'].includes(this.sensor.state);
    this.stopEANCamera();
    this.main.innerHTML = (missing ? '<p class="notice">'+this.t(32)+'</p>' : '')+'<div class="view">'+view+'</div><p id="status" class="notice busy" role="status"></p>';
    this.syncFoldView();
    if(this.page==='shopping') {
      const input=this.main.querySelector('#sm-quick-add input');
      if(draftValue!=null) input.value=draftValue;
      if(draftShop!=null) input.form.elements.shop.value=draftShop;
      if(draftSelected && draftSelected===input.value) {
        input.form.dataset.selectedProduct=draftSelected;
        input.form.dataset.quantity=draftQuantity || '1';
        this.paintCompactDraftQuantity(input.form);
        this.paintCompactDraftPack(input.form,draftPack);
      }
      if(wasTyping) input.focus({preventScroll:true});
      this.paintCompactShopping();
      void this.loadCompactPackages();
    }
    this.renderCatalogue();
    this.renderPackages();
    this.renderStorePanel();
    this.renderInventoryPanel();
    this.renderWallet();
    this.renderRecipesPanel();
    this.main.querySelector('#home-layout-settings')?.addEventListener('click',event=>{const button=event.target.closest('button[data-home]');if(button)this.updateHomeLayout(button.dataset.home,button.dataset.key);});
    this.applyAppearance();
    this.showStatus();
    this.highlightLesson();
    this.restoreShoppingPosition(this.main.querySelector('#sm-compact-rows'),shoppingPosition);
  }
  applyAppearance() {
    const saved = this.cardAppearance;
    const palette = ['purple','blue','green','rose','graphite','black'].includes(saved.palette) ? saved.palette : 'green';
    this.root.dataset.palette = palette;
    this.root.dataset.density = saved.density || 'comfortable';
    this.root.dataset.textSize = saved.textSize || 'normal';
    this.root.dataset.photoSize = saved.photoSize || 'standard';
    this.root.dataset.reduceMotion = saved.effect === 'none' ? 'true' : 'false';
    const pl = this.language === 'pl';
    if (!this.shadowRoot.querySelector('#shopmate-appearance-style')) {
      const style = document.createElement('style');
      style.id = 'shopmate-appearance-style';
      style.textContent = [
        '.app[data-palette]{--accent:#5932a9;--appearance-on:#fff}',
        '.app[data-palette=blue]{--accent:#2158a3}.app[data-palette=green]{--accent:#1b6846}.app[data-palette=rose]{--accent:#922b59}.app[data-palette=graphite]{--accent:#414a58}.app[data-palette=black]{--accent:#111;--bg:#f8f8f8;--surface:#fff;--ink:#111;--border:#d4d4d4}',
        '.app.dark[data-palette]{--accent:#d5baff;--appearance-on:#171124}.app.dark[data-palette=blue]{--accent:#b7d3ff}.app.dark[data-palette=green]{--accent:#a9e7bf}.app.dark[data-palette=rose]{--accent:#ffc0dc}.app.dark[data-palette=graphite]{--accent:#dce5f5}.app.dark[data-palette=black]{--accent:#fff;--bg:#141414;--surface:#222;--ink:#fff;--muted:#e0e0e0;--border:#555}',
        '.app[data-palette] nav button[aria-current=page],.app[data-palette] .primary,.app[data-palette] .btn.primary{background:var(--accent);color:var(--appearance-on);border-color:var(--accent)}',
        '.app[data-palette] .appearance-preview{background:var(--surface);color:var(--ink);border:1px solid var(--border);border-left:3px solid var(--accent);border-radius:9px;padding:12px;max-width:24rem}',
        '.app[data-density=compact] .row{padding-block:6px}.app[data-text-size=large] main{font-size:1.13em}.app[data-photo-size=larger] .art{min-height:150px}.app[data-photo-size=larger] .art img{max-height:100%;object-fit:contain}',
        '.app[data-reduce-motion=true] *{animation-duration:.001ms!important;transition-duration:.001ms!important}@media(prefers-reduced-motion:reduce){.app *{animation-duration:.001ms!important;transition-duration:.001ms!important}}',
        '.app[data-palette=purple]{--bg:#f7f1fd;--surface:#fff;--ink:#251a36;--muted:#584d69;--border:#daceec}.app.dark[data-palette=purple]{--bg:#1b1525;--surface:#281e35;--ink:#faf4ff;--muted:#d6c9e0;--border:#5a4870}',
        '.app[data-palette=blue]{--bg:#f0f6ff;--surface:#fff;--ink:#14243a;--muted:#425774;--border:#c4d6ed}.app.dark[data-palette=blue]{--bg:#172130;--surface:#1f2b3d;--ink:#f1f7ff;--muted:#bdcfea;--border:#4b6182}',
        '.app[data-palette=rose]{--bg:#fff3f8;--surface:#fff;--ink:#432238;--muted:#714a61;--border:#ead1df}.app.dark[data-palette=rose]{--bg:#291d26;--surface:#35232e;--ink:#fff2f8;--muted:#e5c4d6;--border:#6d465e}',
        '.app[data-palette=graphite]{--bg:#f3f5f8;--surface:#fff;--ink:#1e2734;--muted:#4e5868;--border:#cdd2dc}.app.dark[data-palette=graphite]{--bg:#20242c;--surface:#282d36;--ink:#f1f4f9;--muted:#c4ccd8;--border:#525b6b}',
        '.app[data-palette] .hero{background:var(--surface);border:1px solid var(--border)}.appearance-shortcuts{margin-block:14px}.appearance-shortcuts .grid{display:grid;grid-auto-flow:column;grid-template-columns:none;grid-auto-columns:minmax(140px,42%);overflow-x:auto;scroll-snap-type:x proximity;padding-block:6px}.appearance-shortcuts .tile{scroll-snap-align:start}',
        '@media(max-width:640px){.app{padding-bottom:74px}.app>nav{position:fixed;inset-inline:8px;bottom:max(8px,env(safe-area-inset-bottom));margin:0 auto;max-width:520px;z-index:3;display:flex;overflow-x:auto;gap:5px;border:1px solid var(--border);border-radius:15px;padding:5px;background:var(--surface);box-shadow:0 3px 12px #0003}.app>nav button{flex:0 0 auto;min-width:52px;min-height:44px}.app>nav .mobile-search{position:sticky;right:0;background:var(--surface);color:var(--ink)}}@media(min-width:641px){.app>nav .mobile-search{display:none}}'
      ].join('\n');
      this.shadowRoot.append(style);
    }
    if (!this.shadowRoot.querySelector('#sm-reference-style')) {
      const style = document.createElement('style');
      style.id = 'sm-reference-style';
      style.textContent = referenceStyle;
      this.shadowRoot.append(style);
    }
    const nav = this.root.querySelector('nav');
    if (this.cardTabs.includes('products')&&!nav.querySelector('.mobile-search')) {
      const search = document.createElement('button');
      search.type = 'button';
      search.className = 'mobile-search';
      search.setAttribute('aria-label', pl ? 'Szukaj produktu' : 'Find a product');
      search.innerHTML = icon('mdi:magnify');
      search.addEventListener('click',()=>{this.page='products';this.render();this.main.querySelector('#search')?.focus()});
      nav.append(search);
    }
    if (this.page === 'home' && !this.main.querySelector('.appearance-shortcuts') && this.products?.length) {
      const section = document.createElement('section');
      section.className = 'appearance-shortcuts';
      const label = pl ? 'Produkty pod ręką' : 'Products at a glance';
      section.innerHTML = '<h2>'+label+'</h2>'+this.productGrid(this.products.slice(0,6));
      this.main.querySelector('.sm-home-activity')?.prepend(section);
    }
    if (this.page !== 'settings' || this.main.querySelector('#shopmate-appearance')) return;
    const panel = document.createElement('section');
    panel.id = 'shopmate-appearance';
    panel.className = 'settings';
    const heading = document.createElement('h2');
    heading.textContent = pl ? 'Wygląd i personalizacja' : 'Appearance and personalisation';
    panel.append(heading);
    const preview = document.createElement('p');
    preview.className = 'appearance-preview';
    preview.textContent = pl ? 'Podgląd · Dodano do listy Tesco' : 'Preview · Added to the Tesco list';
    const controls = [
      ['palette', pl?'Kolor motywu':'Theme colour', palette, [['purple',pl?'Fioletowy':'Purple'],['blue',pl?'Niebieski':'Blue'],['green',pl?'Zielony':'Green'],['rose',pl?'Różowy':'Rose'],['graphite',pl?'Grafitowy':'Graphite'],['black',pl?'Czarny':'Black']]],
      ['density',pl?'Układ listy':'List layout',saved.density||'comfortable',[['comfortable',pl?'Przestronny':'Comfortable'],['compact',pl?'Kompaktowy':'Compact']]],
      ['textSize',pl?'Rozmiar tekstu':'Text size',saved.textSize||'normal',[['normal',pl?'Normalny':'Normal'],['large',pl?'Duży':'Large']]],
      ['photoSize',pl?'Rozmiar zdjęć':'Photo size',saved.photoSize||'standard',[['standard',pl?'Standardowe':'Standard'],['larger',pl?'Większe':'Larger']]],
      ['effect',pl?'Efekt animacji':'Animation effect',saved.effect||'fade',[['fade',pl?'Pojawienie':'Fade'],['slide',pl?'Przesunięcie':'Slide'],['pulse',pl?'Puls':'Pulse'],['none',pl?'Bez animacji':'No animation']]]
    ];
    for (const [key,label,current,options] of controls) {
      const wrapper = document.createElement('label');
      const select = document.createElement('select');
      select.id = 'appearance-' + key;
      wrapper.htmlFor = select.id;
      wrapper.append(label,select);
      for (const [value,name] of options) select.add(new Option(name,value));
      select.value=current;
      select.addEventListener('change',event=>{
        event.stopPropagation();
        this.settings.appearance = {...this.settings.appearance,[key]:select.value};
        this.persistSettings();
        this.applyAppearance();
        if(key==='effect') this.playAppearanceEffect(preview);
      });
      panel.append(wrapper);
    }
    panel.append(preview);
    this.main.querySelector('.settings')?.after(panel);
  }
  playAppearanceEffect(target) {
    this.appearanceAnimation?.cancel();
    const effect = this.cardAppearance.effect || 'fade';
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (SM_EFFECT_FRAMES[effect]) this.appearanceAnimation = target?.animate?.(SM_EFFECT_FRAMES[effect],{duration:540,easing:'ease-out'});
  }
  showStatus() {
    const status = this.main.querySelector('#status');
    if (status) status.textContent = this.listFailed ? this.t(48)+(this.hasList ? ' '+this.t(49) : '') : this.notice != null ? this.t(this.notice) : this.loading && !this.hasList ? this.t(47) : '';
    this.main.setAttribute('aria-busy',String(Boolean(this.loading || this.saving)));
  }
  async refresh() {
    if (!this._hass?.callWS || !this.todoListId) return;
    if (this.loading) { this.refreshAgain = true; return this.loading; }
    this.loading = (async () => {
      do {
        this.refreshAgain = false;
        try {
          const response = await this._hass.callWS({type:'todo/item/list',entity_id:this.todoListId});
          this.items = array(response.items);
          this.hasList = true;
          this.listFailed = false;
        } catch {
          this.listFailed = true;
        }
      } while (this.refreshAgain);
    })();
    this.showStatus();
    try { await this.loading; } finally { this.loading = null; }
    if(this.page==='shopping') this.paintCompactShopping();
    else if(this.page==='home') this.renderView();
    this.showStatus();
    this.renderInventoryItems();
  }
  change(input) {
    if(input.id==='store-filter' && input.closest('.sm-compact')) {
      this.selectedStore=input.value;this.compactNotice='';this.paintCompactShopping();return;
    }
    if(input.dataset.home==='visible'){this.updateHomeLayout('visible',input.dataset.key,input.checked);return;}
    if(input.id==='settings-default-store'){void this.updateStoreList('default',{store:input.value}).then(()=>this.renderView());return;}
    if (input.id === 'category') { this.category = input.value; this.renderCatalogue(); return; }
    if (this.page !== 'settings' || !this.main.contains(input) || !Object.hasOwn(this.settings,input.name)) return;
    this.settings[input.name] = input.type === 'checkbox' ? input.checked : input.value;
    this.persistSettings();
    this.render();
    this.main.querySelector('[name="'+input.name+'"]')?.focus({preventScroll:true});
  }
  persistSettings() {
    const user = this._hass?.user?.id;
    const data = JSON.parse(JSON.stringify(this.settings));
    this.profileRevision = (this.profileRevision || 0) + 1;
    if (!user) return;
    try { localStorage.setItem(this.profileKey(user),JSON.stringify(data)); } catch {}
    const send = this._hass.callWS.bind(this._hass);
    this.profileWrite = Promise.resolve(this.profileWrite).catch(()=>{}).then(async () => {
      if (this._hass?.user?.id !== user) return;
      try {
        await send({type:'frontend/set_user_data', key:'shopmate-app-profile', value:data});
        this.profileError = false;
      } catch {
        this.profileError = true;
      }
    });
  }
  profileKey(user) { return 'shopmate-app-profile:' + user; }
  async loadProfile() {
    const user = this._hass?.user?.id;
    if (!this.isConnected || !user || this.profileUser === user) return;
    this.profileUser = user;
    const revision = this.profileRevision || 0;
    let local = null, legacy = null;
    try {
      local = JSON.parse(localStorage.getItem(this.profileKey(user)) || 'null');
      legacy = this.profileLoadedUser ? null : JSON.parse(localStorage.getItem('shopmate-app-card') || 'null');
    } catch {}
    const defaults = {language:'en',theme:'auto',photos:true,showRemove:true,size:'compact',categoryOrder:[],homeOrder:[],homeHidden:[]};
    let profile, online = false;
    try {
      ({value:profile} = await this._hass.callWS({type:'frontend/get_user_data', key:'shopmate-app-profile'}));
      online = true;
    } catch {}
    if (this._hass?.user?.id !== user || (this.profileRevision || 0) !== revision) return;
    const selected = profile || local || legacy;
    this.settings = {...defaults,...selected,language:selected?.language === 'pl' ? 'pl' : 'en'};
    this.profileLoadedUser = user;
    this.render();
    if (online && !profile && selected) this.persistSettings();
    if (!this.settings.welcomeComplete && this.page === 'home' && !this.dialog.open) this.openWelcome();
  }
  renderAcademy() {
    const pl = this.language === 'pl';
    return '<section id="sm-academy" class="sm-panel"><h2>'+this.learnText('Akademia ShopMate','ShopMate Academy')+'</h2><div class="sm-shortcuts">'+
      this.button(this.learnText('Uruchom powitanie','Open welcome'),'welcome')+
      Object.entries(this.lessons()).map(([key,lesson])=>this.button(lesson.title,'academy-lesson',key)).join('')+'</div></section>';
  }
  learnText(pl,en) { return this.language === 'pl' ? pl : en; }
  openWelcome() {
    if (this.welcome?.open) return;
    const t = (pl,en) => this.learnText(pl,en);
    const dialog = document.createElement('dialog');
    dialog.className = 'sm-welcome';
    dialog.setAttribute('aria-labelledby','sm-welcome-heading');
    this.welcome = dialog;
    let index = 0;
    const finish = async (tour=false) => {
      this.settings.welcomeComplete = true;
      this.persistSettings();
      dialog.close();
      this.page = 'home';
      this.render();
      if (tour) this.startLesson('first-shop');
      else this.main.querySelector('h1')?.scrollIntoView({block:'nearest'});
      await this.profileWrite;
      if (this.profileError) {
        const status = this.main.querySelector('#status');
        if (status) status.textContent = t('Preferencje zapisano lokalnie. Synchronizacja jest niedostępna.','Preferences saved locally. Sync is unavailable.');
      }
    };
    const draw = () => {
      const titles = [t('Witaj w ShopMate','Welcome to ShopMate'),t('Wybierz język','Choose your language'),t('Dopasuj wygląd','Choose your look'),t('Zrób pierwsze zakupy','Get ready to shop')];
      const pages = [
        '<p>'+t('Zaplanuj wspólne zakupy, sprawdzaj zapasy i miej karty lojalnościowe pod ręką.','Plan shared shopping, track what you have and keep loyalty cards close at hand.')+'</p>',
        '<p>'+t('Język zmienisz także w Ustawieniach ShopMate.','You can change this in ShopMate Settings whenever you like.')+'</p>'+
          this.select('language',t('Język ShopMate','ShopMate language'),[{id:'pl',name:'Polski'},{id:'en',name:'English'}],this.language),
        this.select('theme',t('Motyw','Theme'),[{id:'auto',name:t('Systemowy','System')},{id:'light',name:t('Jasny','Light')},{id:'dark',name:t('Ciemny','Dark')}],this.settings.theme)+
          this.select('palette',t('Kolor','Colour'),[['purple','Fioletowy','Purple'],['blue','Niebieski','Blue'],['green','Zielony','Green'],['rose','Różowy','Rose'],['graphite','Grafitowy','Graphite'],['black','Czarny','Black']].map(([id,pl,en])=>({id,name:t(pl,en)})),this.settings.appearance?.palette || 'green'),
        '<p>'+t('Znajdź produkt w Katalogu, wybierz sklep i odhacz zakupy. W menu Więcej otworzysz spiżarnię, przepisy i karty.','Find a product in Catalogue, choose a store and check it off as you shop. More opens pantry, recipes and cards.')+'</p>'
      ];
      dialog.innerHTML = '<div class="sm-welcome-logo">'+icon('mdi:basket-outline')+' ShopMate</div><h2 id="sm-welcome-heading">'+titles[index]+'</h2>'+pages[index]+
        '<div class="actions">'+this.button(index === 3 ? t('Przejdź do Startu','Go to Home') : t('Dalej','Next'),'welcome-next','',true)+
        (index === 3 ? this.button(t('Pokaż pierwsze zakupy','Show me how to shop'),'welcome-tour') : this.button(t('Pomiń etap','Skip step'),'welcome-next'))+
        this.button(t('Zakończ','Finish'),'welcome-finish')+'</div>';
    };
    dialog.addEventListener('change',({target})=>{
      if (target.name === 'palette') this.settings.appearance = {...this.settings.appearance,palette:target.value};
      else this.settings[target.name] = target.value;
      this.render();
      if (target.name === 'language') draw();
    });
    dialog.addEventListener('click',event=>{
      const action = event.target.closest('button')?.dataset.do;
      if (action === 'welcome-tour') void finish(true);
      if (action === 'welcome-finish' || (action === 'welcome-next' && index === 3)) void finish();
      else if (action === 'welcome-next') { index += 1; draw(); dialog.querySelector('.primary')?.focus(); }
    });
    dialog.addEventListener('cancel',event=>{event.preventDefault();void finish();});
    dialog.addEventListener('close',()=>dialog.remove(),{once:true});
    this.root.append(dialog);
    draw();
    dialog.showModal();
  }
  lessons() {
    const t = (pl,en) => this.learnText(pl,en);
    const step = (page,selector,pl,en) => ({page,selector,copy:t(pl,en)});
    const list = step('shopping','#store-filter','Wybierz sklep, aby zostawić na ekranie jego listę.','Choose a store to show its list.');
    const bought = step('shopping','[data-store-action="bought"],#store-results','Przycisk Kupione usuwa aktywną pozycję z zakupów i zapisuje ją w historii.','Bought takes an active item off the list and records it in history.');
    const search = step('products','#search','Wpisz nazwę i wybierz właściwy produkt z wyników.','Enter a name and choose the product from the results.');
    const add = step('products','#catalogue [data-do="add"]','Dodaj otwiera formularz. Wybierz wariant, ilość i listę sklepu. Po zapisie potwierdzenie prowadzi do tej listy.','Add opens the form. Choose a variant, quantity and store list. After saving, the confirmation links to that list.');
    return {
      home:{title:t('Start','Home'),steps:[step('home','.hero','Tutaj znajdziesz podsumowanie i szybkie dodawanie.','Find your summary and quick add here.'),step('home','.sm-home .sm-panel','Wybierz sklep, aby otworzyć jego listę.','Select a store to open its list.')]},
      shopping:{title:t('Lista zakupów','Shopping list'),steps:[list,bought,step('shopping','[data-store-action="item_edit"],[data-do="edit"],#store-results','Edytuj otwiera zmianę nazwy, wariantu lub ilości aktywnej pozycji.','Edit changes the name, variant or quantity of an active item.')]},
      products:{title:t('Katalog','Catalogue'),steps:[search,add]},
      scanner:{title:t('Skaner','Scanner'),steps:[step('products','#start-ean','Uruchom kamerę i trzymaj cały kod w kadrze.','Start the camera and keep the entire barcode in frame.'),step('products','#ean-lookup','Możesz też wpisać kod ręcznie albo użyć zdjęcia.','You can also enter the code manually or use a photo.')]},
      inventory:{title:t('Spiżarnia','Pantry'),steps:[step('inventory','[data-inv="add"]','Dodaj zapas i wybierz miejsce, ilość oraz jednostkę.','Add stock and choose a location, quantity and unit.'),step('inventory','#inv-content','Tu zobaczysz zapisane zapasy i braki.','See stock and shortages here.')]},
      recipes:{title:t('Przepisy','Recipes'),steps:[step('recipes','#recipes-panel','Otwórz przepis i dopasuj porcje.','Open a recipe and adjust the servings.'),step('recipes','#recipes-panel','Podgląd porównuje składniki z zapasem. Dodanie braków i zużycie wymagają potwierdzenia.','The preview compares ingredients with stock. Confirm before adding shortages or using stock.')]},
      wallet:{title:t('Karty lojalnościowe','Loyalty cards'),steps:[step('wallet','[data-wallet="add"]','Dodaj nazwę i kod karty.','Add a card name and barcode.'),step('wallet','[data-wallet="show"],#wallet-cards','Przy kasie otwórz kod zapisanej karty.','Open a saved card’s barcode at checkout.')]},
      smart:{title:t('Historia','History'),steps:[step('smart','h1','Historia zawiera kupione pozycje z listy wspólnej i list sklepów.','History shows purchases from the shared and store lists.')]},
      stores:{title:t('Sklepy','Stores'),steps:[step('stores','#create-store','Dodaj sklep, żeby prowadzić osobną listę.','Add a store to keep its own list.'),step('stores','#default-store','Domyślny sklep podpowiada cel przy dodawaniu.','The default store is suggested when you add items.')]},
      settings:{title:t('Ustawienia','Settings'),steps:[step('settings','select[name="language"]','Wybierz język ShopMate.','Choose the ShopMate language.'),step('settings','#shopmate-appearance','Dopasuj kolory, wielkość tekstu i animację.','Adjust colours, text size and animation.')]},
      'first-shop':{title:t('Pierwsze zakupy','First shopping trip'),steps:[search,add,list,bought]}
    };
  }
  startLesson(key) {
    const lessons = this.lessons();
    const lesson = lessons[key] || lessons.home;
    const sequence = Object.keys(lessons).filter(id=>id !== 'first-shop');
    this.lesson = {lesson,index:0,key,paused:false};
    this.root.querySelector('.sm-coach')?.remove();
    const panel = document.createElement('section');
    panel.className = 'sm-coach';
    panel.setAttribute('aria-label', lesson.title);
    panel.addEventListener('click',event=>{
      const action = event.target.closest('button')?.dataset.do;
      if (!action) return;
      if (action === 'lesson-close') {
        panel.remove();
        this.lesson = null;
        this.highlightLesson();
        this.root.querySelector('[data-do="help"]')?.focus();
        return;
      }
      if (action === 'lesson-pause') this.lesson.paused = !this.lesson.paused;
      if (action === 'lesson-restart') {this.lesson.index=0;this.lesson.paused=false;}
      if (action === 'lesson-next') {
        if (this.lesson.index + 1 === lesson.steps.length) {this.startLesson(sequence[(sequence.indexOf(key)+1)%sequence.length]);return;}
        this.lesson.index += 1;
        this.lesson.paused = false;
      }
      draw();
    });
    panel.addEventListener('keydown',event=>{if(event.key==='Escape')panel.querySelector('[data-do="lesson-close"]')?.click();});
    const t = (pl,en) => this.learnText(pl,en);
    const draw = () => {
      const {index,paused} = this.lesson;
      const current = lesson.steps[index];
      if (this.page !== current.page) { this.page=current.page; this.render(); }
      panel.innerHTML = '<h2>'+esc(lesson.title)+'</h2><p aria-live="polite">'+esc(current.copy)+'</p><div class="actions">'+
        this.button(index+1 < lesson.steps.length ? t('Dalej','Next') : t('Następna lekcja','Next lesson'),'lesson-next','',true)+
        this.button(paused ? t('Wznów','Resume') : t('Wstrzymaj','Pause'),'lesson-pause')+
        this.button(t('Od początku','Replay'),'lesson-restart')+this.button(t('Zamknij','Close'),'lesson-close')+'</div>';
      this.highlightLesson(!paused);
      panel.querySelector('.primary')?.focus({preventScroll:true});
    };
    this.root.append(panel);
    draw();
  }
  highlightLesson(scroll=false) {
    this.main.querySelector('.sm-lesson-target')?.classList.remove('sm-lesson-target');
    const step = this.lesson?.lesson.steps[this.lesson.index];
    if (!step || this.lesson.paused || step.page !== this.page) return;
    const target = this.main.querySelector(step.selector);
    target?.classList.add('sm-lesson-target');
    if (scroll) target?.scrollIntoView({block:'center',behavior:'instant'});
  }

  async clickAction(event) {
    if(this.compactQuantity&&!event.target.closest('.sm-row-quantity')) {
      this.compactQuantity=null;
      queueMicrotask(()=>this.paintCompactShopping());
    }
    const button = event.target.closest('button[data-do]');
    if (!button) return;
    const {do:action,key} = button.dataset;
    if(action.startsWith('compact-')) { await this.compactAction(action,key); return; }
    if (action==='help' || action==='academy-lesson') {
      const lesson = key || (this.page === 'products' && this.scannerContext ? 'scanner' : this.page);
      this.startLesson(lesson);
      return;
    }
    if (action==='welcome') {
      this.openWelcome();
      return;
    }
    if (action==='open-academy') {
      this.page='settings';
      this.render();
      this.main.querySelector('#sm-academy')?.scrollIntoView({block:'start'});
      this.main.querySelector('#sm-academy button')?.focus({preventScroll:true});
      return;
    }
    if (action==='find-product') {
      this.page='products';
      this.render();
      this.main.querySelector('#search')?.focus();
      return;
    }
    if (action==='open-shop') {
      this.selectedStore=key==='shared'?'':key;
      this.page='shopping';
      this.render();
      await this.refresh();
      if (key==='shared') this.main.querySelector('#sm-shared-list')?.scrollIntoView({block:'start'});
      return;
    }
    if (action==='go-scanner') {
      if(this.dialog.open) this.dialog.close();
      this.compactCatalogueStore='';
      this.scannerContext=true;
      this.page='products'; this.render();
      const scanner=this.main.querySelector('#start-ean'); scanner?.scrollIntoView({block:'nearest'}); scanner?.focus(); return;
    }
    if (action === 'navigate') {
      this.scannerContext=false;
      this.page = key; this.notice = null; this.render();
      this.root.querySelector('[aria-current="page"]')?.focus();
      if (key === 'shopping') void this.refresh();
      return;
    }
    if (action === 'up' || action === 'down') { this.moveCategory(key,action === 'up' ? -1 : 1); return; }
    if (action === 'refresh') {
      if (this.page === 'recipes') this.renderRecipesPanel();
      if (this.page === 'inventory') void this.loadInventory();
      if (this.page === 'stores') void this.loadStoreLists();
      if (this.page === 'wallet') await this.loadWallet();
    }
    if (action === 'refresh') { this.notice = null; await this.refresh(); return; }
    if (action === 'cancel') { this.dialog.close(); return; }
    if (this.saving) return;
    if(action==='stock-product') {
      const product=this.products.find(p=>String(p.id)===key);
      if(product){await this.loadInventory();this.openInventoryForm(null,'',{id:product.id,name:product.name,image:''});}
      return;
    }
    if (action === 'add') {
      const product = this.products.find(p => String(p.id) === key);
      if (product) this.openAdd(product);
      return;
    }
    const item = this.items.find(entry => entry.uid === key);
    if (!item) return;
    if (action === 'edit') this.openEdit(item);
    if (action === 'remove') this.openForm(this.t(16),'<p>'+esc(item.summary)+'</p>',{action:'remove',item},this.t(16));
    if (action === 'bought') await this.save('todo','update_item',{entity_id:this.todoListId,item:item.uid,status:'completed'});
  }
  openForm(title, fields, formAction, label = this.t(14)) {
    this.formAction = formAction;
    this.dialog.setAttribute('aria-labelledby','shopmate-dialog-title');
    this.dialog.innerHTML = '<form><h2 id="shopmate-dialog-title">'+esc(title)+'</h2>'+fields+'<p class="notice" role="status" id="form-status"></p><div class="actions">'+this.button(this.t(17),'cancel')+'<button class="btn primary" type="submit">'+esc(label)+'</button></div></form>';
    this.dialog.showModal();
  }
  openAdd(product) {
    const variants = array(product.options || product.pack_options).map(option => ({id:option.name,name:option.name}));
    const learning = this.page === 'products' ? null : this.data.learning?.[product.id];
    const available = array(this.data.shop_modes || this.data.shops);
    const shop = available.find(value => [value.id,value.name].includes(learning?.favorite_shop));
    const variant = variants.find(value => normalize(value.id) === normalize(learning?.favorite_variant));
    this.openForm(product.name,
      this.select('variant',this.t(19),[{id:'',name:this.t(34)},...variants],variant?.id || '')+
      this.quantity(product.default_quantity)+
      (this.storeLists ? '<label>'+this.storeCopy.title+'<select name="list">'+this.storeOptions(this.storeCopy.legacy,this.storeLists.default)+'</select></label>' : '')+
      this.select('shop',this.t(20),[{id:'',name:this.t(34)},...available],shop?.id || '')+
      this.select('priority',this.t(21),[{id:'',name:this.t(34)},...array(this.data.purchase_priorities)],learning?.last_purchase?.priority || product.priority),{action:'add',product},this.t(13));
  }
  quantity(value) { return '<label>'+this.t(18)+'<input name="quantity" type="number" min="1" max="100" step="1" required value="'+esc(Math.min(100,Math.max(1,Number(value)||1)))+'"></label>'; }
  field(name,index,value,required = false) { return '<label>'+this.t(index)+'<input name="'+name+'" value="'+esc(value)+'"'+(required?' required':'')+'></label>'; }
  compactPackField(name, variant, product, required=false) {
    const {options}=shoppingPackChoices(name,product,this.language);
    const current=variant || '';
    const label=this.language==='pl'?'Rozmiar opakowania':'Package size';
    if(!options.length) return this.field('variant',19,current,required);
    const currentOption=options.find(option=>option.id===current||option.name===shoppingPackLabel(current,this.language));
    const selected=currentOption?.id || current;
    const defaultValue=required?'szt.':'';
    if(current&&!currentOption&&!['szt.','pcs'].includes(current)) options.push({id:current,name:shoppingPackLabel(current,this.language)});
    return this.select('variant',label,[{id:defaultValue,name:this.language==='pl'?'Bez rozmiaru':'No package size'},...options],['szt.','pcs',''].includes(selected)?defaultValue:selected);
  }
  openEdit(item, compact=false) {
    const info = this.parseItem(item);
    const pack=compact?this.compactPackField(info.name,info.variant,this.findShoppingProduct(info.name),true):this.field('variant',19,info.variant,true);
    const fields=this.field('name',35,info.name,true)+this.quantity(info.quantity || 1)+(info.format==='legacy'?pack+this.field('shop',20,info.shop)+this.field('priority',21,info.priority):'');
    this.openForm(this.t(15),fields,{action:'edit',item});
  }
  async submit(event) {
    event.preventDefault();
    if(event.target.id==='sm-clear-main') { await this.clearCompactMain(event.target); return; }
    if(event.target.id==='sm-remove-list') { await this.removeCompactList(event.target); return; }
    if(event.target.id==='sm-create-list') { await this.createCompactList(event.target); return; }
    if(event.target.id==='sm-quick-add') { await this.compactAdd(event.target); return; }
    if (this.saving || !this.formAction) return;
    const fields = new FormData(event.target);
    const {action,product,item,store,known} = this.formAction;
    if(action.startsWith('wallet-')){await this.submitWallet(action,fields);return;}
    if(action.startsWith('inv-')) { await this.submitInventory(action,fields); return; }
    if (action === 'package-add') {
      const list=fields.get('list');
      const name=product.names?.[this.language] || product.name;
      const variant=fields.get('variant').trim();
      const quantity=Number(fields.get('quantity'));
      if(list) {
        if(await this.updateStoreList('item_add',{store:list,name,quantity,variant,product:'ean:'+product.ean,category:known?.category || ''})) this.dialog.close();
        else this.dialog.querySelector('#form-status').textContent=this.t(29);
      } else await this.save('shopmate','add_to_list',{product_name:name.replaceAll(' - ',' \u2013 '),variant:variant.replaceAll(' - ',' \u2013 '),quantity,...shoppingMergeOptions(name)});
      return;
    }
    if (action === 'store-edit') {
      const data = {store,item,name:fields.get('name'),variant:fields.get('variant'),quantity:Number(fields.get('quantity'))};
      const submit = event.submitter;
      if (submit) submit.disabled = true;
      try {
        if (await this.updateStoreList('item_edit',data)) this.dialog.close();
        else this.dialog.querySelector('#form-status').textContent = this.storeCopy.failed;
      } finally {
        if (submit) submit.disabled = false;
      }
      return;
    }
    if (action === 'store-remove') { if (await this.updateStoreList('remove',{store,item})) { this.lastStoreRemoval = {store,item}; this.compactNotice=this.compactCopy.removed;this.dialog.close(); this.renderStoreResults(); } return; }
    if (action === 'add') {
      const selection = fields.get('list');
      if (selection) {
        if (await this.updateStoreList('item_add',{store:selection,name:product.name,product:product.id,category:product.category || '',variant:fields.get('variant'),quantity:Number(fields.get('quantity')),priority:fields.get('priority')})) this.dialog.close();
        return;
      }
      await this.save('shopmate','add_to_list',{product_name:product.id,variant:fields.get('variant'),quantity:Number(fields.get('quantity')),shop:fields.get('shop'),priority:fields.get('priority'),...shoppingMergeOptions(product.name)});
      return;
    }
    if (action === 'remove') { await this.save('todo','remove_item',{entity_id:this.todoListId,item:item.uid}); return; }
    const name = fields.get('name').trim();
    if (!name) { this.dialog.querySelector('#form-status').textContent = this.t(29); return; }
    const rename=fields.has('variant') ? [name,fields.get('quantity')+' x '+fields.get('variant').trim(),fields.get('shop').trim(),fields.get('priority').trim()].join(' - ') : name+' × '+fields.get('quantity');
    if (fields.has('variant') && [name,fields.get('variant'),fields.get('shop'),fields.get('priority')].some(value => value.includes(' - '))) {
      this.dialog.querySelector('#form-status').textContent = this.language === 'pl' ? 'Usu\u0144 separator \u201e - \u201d z p\u00f3l.' : 'Remove the \u201c - \u201d separator from the fields.';
      return;
    }
    await this.save('todo','update_item',{entity_id:this.todoListId,item:item.uid,rename});
  }
  async save(domain, service, data) {
    this.saving = true;
    const submit = this.dialog.querySelector('[type="submit"]');
    if (submit) submit.disabled = true;
    this.showStatus();
    try {
      await this._hass.callService(domain,service,data);
      if (this.dialog.open) this.dialog.close();
      this.notice = 31;
      await this.refresh();
      if (domain === 'shopmate' && service === 'add_to_list') this.showPurchaseConfirmation();
      return true;
    } catch {
      this.notice = 29;
      if (this.dialog.open) this.dialog.querySelector('#form-status').textContent = this.t(29);
      await this.refresh();
      return false;
    } finally {
      this.saving = false;
      if (submit) submit.disabled = false;
      this.showStatus();
    }
  }
}

if (!customElements.get('shopmate-app-card-editor')) customElements.define('shopmate-app-card-editor',ShopMateCardEditor);
if (!customElements.get(TAG)) customElements.define(TAG,ShopMateAppCard);
window.customCards ||= [];
if (!window.customCards.some(card => card.type === TAG)) {
  window.customCards.push({type:TAG,name:'ShopMate App',description:'Shopping list, product catalogue and purchase history',preview:true});
}
