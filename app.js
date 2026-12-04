/* JY Trading Terminal - client-side starter. No API key is embedded in this file. */
const $ = (id) => document.getElementById(id);
const STORAGE = { key: 'jytd_api_key', watch: 'jytd_watchlist', prefs: 'jytd_indicators' };
const DEFAULT_WATCHLIST = ['AAPL','MSFT','NVDA','AMZN','META','SPY'];
let watchlist = JSON.parse(localStorage.getItem(STORAGE.watch) || 'null') || DEFAULT_WATCHLIST;
let currentSymbol = 'AAPL';
let currentBars = [];
let currentDailyBars = [];
let currentTimeframe = 'daily';
let priceChart, rsiChart, candleSeries, volumeSeries, rsiSeries;
let maSeries = {};
let cachedBars = new Map();

const fmt = (n, digits=2) => Number.isFinite(n) ? n.toFixed(digits) : '—';
const dateStr = (d) => d.toISOString().slice(0,10);
const today = new Date();

function initCharts(){
  if (!window.LightweightCharts) { $('chartMessage').textContent = 'Chart library failed to load. Check your internet connection.'; return; }
  const common = { layout:{background:{type:'solid',color:'#0f1928'},textColor:'#91a0b8'}, grid:{vertLines:{color:'#1b2a3f'},horzLines:{color:'#1b2a3f'}}, rightPriceScale:{borderColor:'#26364d'}, timeScale:{borderColor:'#26364d',timeVisible:false}, crosshair:{vertLine:{color:'#50627d'},horzLine:{color:'#50627d'}} };
  priceChart = LightweightCharts.createChart($('priceChart'), {...common, height:$('priceChart').clientHeight, localization:{priceFormatter:p=>p.toFixed(2)}});
  candleSeries = priceChart.addSeries(LightweightCharts.CandlestickSeries,{upColor:'#20c997',downColor:'#ff647c',borderUpColor:'#20c997',borderDownColor:'#ff647c',wickUpColor:'#20c997',wickDownColor:'#ff647c'});
  volumeSeries = priceChart.addSeries(LightweightCharts.HistogramSeries,{priceScaleId:'volume',priceFormat:{type:'volume'},lastValueVisible:false,priceLineVisible:false});
  priceChart.priceScale('volume').applyOptions({scaleMargins:{top:0.82,bottom:0}});
  for (const [key,color] of Object.entries({ma10:'#f6c85f',ma20:'#6fa8ff',ma40:'#c792ea',ma50:'#ff9f68',ma100:'#66d9e8',ma200:'#e6edf7',bb:'#71839e'})) maSeries[key]=priceChart.addSeries(LightweightCharts.LineSeries,{color,lineWidth:key==='bb'?1:2,priceLineVisible:false,lastValueVisible:false,crosshairMarkerVisible:false});
  rsiChart = LightweightCharts.createChart($('rsiChart'),{...common,height:$('rsiChart').clientHeight,rightPriceScale:{borderColor:'#26364d'},timeScale:{visible:false,borderColor:'#26364d'},leftPriceScale:{visible:false}});
  rsiSeries = rsiChart.addSeries(LightweightCharts.LineSeries,{color:'#b58cff',lineWidth:2,priceLineVisible:false,lastValueVisible:true});
  rsiSeries.createPriceLine({price:70,color:'#9b5965',lineWidth:1,lineStyle:2,axisLabelVisible:true,title:'70'});
  rsiSeries.createPriceLine({price:30,color:'#4e8c7a',lineWidth:1,lineStyle:2,axisLabelVisible:true,title:'30'});
  const resize = () => { priceChart.applyOptions({width:$('priceChart').clientWidth,height:$('priceChart').clientHeight}); rsiChart.applyOptions({width:$('rsiChart').clientWidth,height:$('rsiChart').clientHeight}); };
  new ResizeObserver(resize).observe($('priceChart')); new ResizeObserver(resize).observe($('rsiChart'));
}

function sma(values, period){ return values.map((_,i)=> i+1<period ? null : values.slice(i+1-period,i+1).reduce((a,b)=>a+b,0)/period); }
function ema(values, period){ const out=Array(values.length).fill(null); if(values.length<period)return out; const k=2/(period+1); let prev=values.slice(0,period).reduce((a,b)=>a+b,0)/period; out[period-1]=prev; for(let i=period;i<values.length;i++){prev=values[i]*k+prev*(1-k);out[i]=prev;} return out; }
function rsi(values, period=14){ const out=Array(values.length).fill(null); if(values.length<=period)return out; let gain=0,loss=0; for(let i=1;i<=period;i++){const d=values[i]-values[i-1];gain+=Math.max(d,0);loss+=Math.max(-d,0);} let ag=gain/period,al=loss/period; out[period]=al===0?100:100-100/(1+ag/al); for(let i=period+1;i<values.length;i++){const d=values[i]-values[i-1];ag=(ag*(period-1)+Math.max(d,0))/period;al=(al*(period-1)+Math.max(-d,0))/period;out[i]=al===0?100:100-100/(1+ag/al);} return out; }
function atr(bars, period=14){const tr=bars.map((b,i)=>i===0?b.high-b.low:Math.max(b.high-b.low,Math.abs(b.high-bars[i-1].close),Math.abs(b.low-bars[i-1].close)));const out=Array(bars.length).fill(null);if(bars.length<period)return out;let v=tr.slice(0,period).reduce((a,b)=>a+b,0)/period;out[period-1]=v;for(let i=period;i<tr.length;i++){v=(v*(period-1)+tr[i])/period;out[i]=v;}return out;}
function adx(bars, period=14){const n=bars.length, tr=[],pdm=[],mdm=[];for(let i=0;i<n;i++){if(i===0){tr.push(bars[i].high-bars[i].low);pdm.push(0);mdm.push(0);continue;}const up=bars[i].high-bars[i-1].high,down=bars[i-1].low-bars[i].low;tr.push(Math.max(bars[i].high-bars[i].low,Math.abs(bars[i].high-bars[i-1].close),Math.abs(bars[i].low-bars[i-1].close)));pdm.push(up>down&&up>0?up:0);mdm.push(down>up&&down>0?down:0);}const out=Array(n).fill(null);if(n<period*2)return out;let sTR=tr.slice(1,period+1).reduce((a,b)=>a+b,0),sP=pdm.slice(1,period+1).reduce((a,b)=>a+b,0),sM=mdm.slice(1,period+1).reduce((a,b)=>a+b,0);const dx=[];for(let i=period;i<n;i++){if(i>period){sTR=sTR-sTR/period+tr[i];sP=sP-sP/period+pdm[i];sM=sM-sM/period+mdm[i];}const p=sTR?100*sP/sTR:0,m=sTR?100*sM/sTR:0;dx.push({i,v:(p+m)?100*Math.abs(p-m)/(p+m):0,p,m});}if(dx.length<period)return out;let a=dx.slice(0,period).reduce((s,x)=>s+x.v,0)/period;out[dx[period-1].i]=a;for(let j=period;j<dx.length;j++){a=(a*(period-1)+dx[j].v)/period;out[dx[j].i]=a;}return out;}
function bollinger(values,period=20,mult=2){const mid=sma(values,period),upper=[],lower=[];for(let i=0;i<values.length;i++){if(mid[i]===null){upper.push(null);lower.push(null);continue;}const a=values.slice(i-period+1,i+1),sd=Math.sqrt(a.reduce((s,x)=>s+(x-mid[i])**2,0)/period);upper.push(mid[i]+mult*sd);lower.push(mid[i]-mult*sd);}return {mid,upper,lower};}
function points(values,bars){return values.map((v,i)=>v===null||!Number.isFinite(v)?null:{time:bars[i].time,value:Number(v)}).filter(Boolean);}

function aggregateBars(dailyBars, timeframe){
  if(timeframe==='daily') return dailyBars;
  const groups = new Map();
  for(const bar of dailyBars){
    const d = new Date(`${bar.time}T00:00:00Z`);
    let key;
    if(timeframe==='monthly'){
      key = `${d.getUTCFullYear()}-${String(d.getUTCMonth()+1).padStart(2,'0')}`;
    } else {
      // ISO-week grouping: move the UTC date back to its Monday.
      const monday = new Date(d);
      const day = (monday.getUTCDay()+6)%7;
      monday.setUTCDate(monday.getUTCDate()-day);
      key = dateStr(monday);
    }
    if(!groups.has(key)) groups.set(key, {time:bar.time,open:bar.open,high:bar.high,low:bar.low,close:bar.close,volume:bar.volume||0});
    else {
      const g=groups.get(key);
      g.high=Math.max(g.high,bar.high);
      g.low=Math.min(g.low,bar.low);
      g.close=bar.close;
      g.volume+=(bar.volume||0);
    }
  }
  return [...groups.values()];
}
function timeframeLabel(){ return currentTimeframe==='weekly'?'weekly':currentTimeframe==='monthly'?'monthly':'daily'; }

async function fetchBars(symbol){
  const key=localStorage.getItem(STORAGE.key);
  if(!key) return demoBars(symbol);
  // Approximate trading-day counts for each selected history window.
  // Twelve Data supports up to 5,000 data points per time_series request.
  const rangeValue=$('rangeSelect').value;
  const outputsize=rangeValue==='max'?5000:({365:260,730:520,1825:1300}[Number(rangeValue)]||1300);
  const url=new URL('https://api.twelvedata.com/time_series');url.searchParams.set('symbol',symbol);url.searchParams.set('interval','1day');url.searchParams.set('outputsize',String(outputsize));url.searchParams.set('order','ASC');url.searchParams.set('apikey',key);
  const response=await fetch(url);if(!response.ok)throw new Error(`HTTP ${response.status}`);const json=await response.json();if(json.status==='error'||json.code)throw new Error(json.message||'Provider API error');if(!json.values)throw new Error('No candle data returned. Check symbol, API access and plan.');
  return json.values.map(x=>({time:x.datetime,open:+x.open,high:+x.high,low:+x.low,close:+x.close,volume:+(x.volume||0)})).filter(x=>[x.open,x.high,x.low,x.close].every(Number.isFinite));
}
function demoBars(symbol){let seed=[...symbol].reduce((a,c)=>a+c.charCodeAt(0),0),rand=()=>{seed=(seed*9301+49297)%233280;return seed/233280};let p=80+rand()*150;const out=[];for(let i=0;i<520;i++){const d=new Date();d.setDate(d.getDate()-(520-i));if(d.getDay()===0||d.getDay()===6)continue;const change=(rand()-.49)*.045;p=Math.max(3,p*(1+change));const o=p*(1+(rand()-.5)*.018),c=p,h=Math.max(o,c)*(1+rand()*.018),l=Math.min(o,c)*(1-rand()*.018);out.push({time:dateStr(d),open:o,high:h,low:l,close:c,volume:Math.round(1000000+rand()*9000000)});}return out;}

function renderChart(bars, dailyBars=currentDailyBars){
  if(!priceChart)return;currentBars=bars;currentDailyBars=dailyBars;const closes=bars.map(x=>x.close),r=rsi(closes),a=atr(bars),adxValues=adx(bars),bb=bollinger(closes);
  candleSeries.setData(bars.map(({time,open,high,low,close})=>({time,open,high,low,close})));
  volumeSeries.setData(bars.map(x=>({time:x.time,value:x.volume,color:x.close>=x.open?'#20c99766':'#ff647c66'})));
  const selected={};document.querySelectorAll('[data-indicator]').forEach(el=>selected[el.dataset.indicator]=el.checked);
  for(const p of [10,20,40,50,100,200]){const key='ma'+p;maSeries[key].applyOptions({visible:!!selected[key]});maSeries[key].setData(points(sma(closes,p),bars));}
  maSeries.bb.applyOptions({visible:!!selected.bb});maSeries.bb.setData(points(bb.upper,bars));
  rsiSeries.setData(points(r,bars));priceChart.timeScale().fitContent();rsiChart.timeScale().fitContent();
  const last=bars.length-1,prev=bars.length-2,change=prev>=0?(bars[last].close/bars[prev].close-1)*100:0;
  $('quoteSymbol').textContent=currentSymbol;$('lastPrice').textContent=fmt(bars[last].close);$('dayChange').textContent=`${change>=0?'+':''}${fmt(change)}% vs prior close`;$('dayChange').style.color=change>=0?'var(--green)':'var(--red)';
  $('rsiValue').textContent=fmt(r[last],1);const dailyWindow=dailyBars.slice(-252);
  $('quickStats').innerHTML=`<div><span>RSI (14)</span><b>${fmt(r[last],1)}</b></div><div><span>ATR (14)</span><b>${fmt(a[last])}</b></div><div><span>ADX (14)</span><b>${fmt(adxValues[last],1)}</b></div><div><span>52W high</span><b>${fmt(Math.max(...dailyWindow.map(x=>x.high)))}</b></div>`;
  $('quoteName').textContent=`${timeframeLabel()[0].toUpperCase()+timeframeLabel().slice(1)} price history`;
  $('chartMessage').textContent=`${bars.length} ${timeframeLabel()} candles · ${bars[0].time} to ${bars[last].time}`;
}
async function loadSymbol(symbol){symbol=symbol.trim().toUpperCase();if(!/^[A-Z0-9.\-]{1,20}$/.test(symbol)){alert('Enter a valid ticker symbol.');return;}currentSymbol=symbol;$('symbolInput').value=symbol;$('quoteSymbol').textContent=symbol;$('chartMessage').textContent=`Loading ${timeframeLabel()} candles…`;$('loadBtn').disabled=true;
  try{const dailyBars=await fetchBars(symbol);cachedBars.set(symbol,dailyBars);const bars=aggregateBars(dailyBars,currentTimeframe);renderChart(bars,dailyBars);$('connectionStatus').textContent=localStorage.getItem(STORAGE.key)?'Twelve Data connected':'Demo data';$('connectionStatus').style.color=localStorage.getItem(STORAGE.key)?'var(--green)':'var(--gold)';renderWatchlist();}
  catch(err){$('chartMessage').textContent=`Data error: ${err.message}`;$('connectionStatus').textContent='Data error';console.error(err);}
  finally{$('loadBtn').disabled=false;}}
function renderWatchlist(){ $('watchlist').innerHTML='';watchlist.forEach(sym=>{const b=document.createElement('button');b.className='watch-item'+(sym===currentSymbol?' active':'');b.innerHTML=`<span>${sym}</span><span>${timeframeLabel()[0].toUpperCase()+timeframeLabel().slice(1)}</span>`;b.onclick=()=>loadSymbol(sym);$('watchlist').appendChild(b);});localStorage.setItem(STORAGE.watch,JSON.stringify(watchlist));}
async function scanWatchlist(){const body=$('screenerBody');body.innerHTML='<tr><td colspan="7" class="empty">Scanning…</td></tr>';const rows=[];for(const sym of watchlist){try{const bars=cachedBars.get(sym)||await fetchBars(sym);cachedBars.set(sym,bars);const c=bars.map(x=>x.close),last=bars.length-1,rv=rsi(c)[last],av=adx(bars)[last],ma40=sma(c,40)[last],high=Math.max(...bars.slice(-252).map(x=>x.high)),dist=(bars[last].close/high-1)*100;let label='Neutral',cls='neutral';if(Number.isFinite(rv)&&rv<71&&bars[last].close>ma40&&dist>-5){label='Trend watch';cls='watch';}if(Number.isFinite(rv)&&rv<71&&bars[last].close>ma40&&dist>-1){label='Breakout watch';cls='bull';}rows.push(`<tr><td>${sym}</td><td>${fmt(bars[last].close)}</td><td>${fmt(rv,1)}</td><td>${fmt(av,1)}</td><td>${fmt(ma40)}</td><td>${fmt(dist,1)}%</td><td><span class="signal ${cls}">${label}</span></td></tr>`);}catch(e){rows.push(`<tr><td>${sym}</td><td colspan="6" class="muted">${e.message}</td></tr>`);}}
 body.innerHTML=rows.join('')||'<tr><td colspan="7" class="empty">No symbols in watchlist.</td></tr>';}

$('loadBtn').addEventListener('click',()=>loadSymbol($('symbolInput').value));$('symbolInput').addEventListener('keydown',e=>{if(e.key==='Enter')loadSymbol($('symbolInput').value)});
$('addSymbolBtn').addEventListener('click',()=>{const s=prompt('Ticker to add (example: AMD)');if(!s)return;const sym=s.trim().toUpperCase();if(!/^[A-Z0-9.\-]{1,20}$/.test(sym))return alert('Invalid ticker.');if(!watchlist.includes(sym))watchlist.push(sym);renderWatchlist();});
$('scanBtn').addEventListener('click',scanWatchlist);document.querySelectorAll('[data-indicator]').forEach(el=>el.addEventListener('change',()=>{if(currentBars.length)renderChart(currentBars,currentDailyBars)}));
$('settingsBtn').addEventListener('click',()=>{$('apiKeyInput').value=localStorage.getItem(STORAGE.key)||'';$('settingsDialog').showModal();});
$('saveKeyBtn').addEventListener('click',()=>{const k=$('apiKeyInput').value.trim();if(!k)return alert('Paste your API key first.');localStorage.setItem(STORAGE.key,k);$('settingsDialog').close();loadSymbol(currentSymbol);});
$('clearKeyBtn').addEventListener('click',()=>{localStorage.removeItem(STORAGE.key);$('apiKeyInput').value='';$('settingsDialog').close();loadSymbol(currentSymbol);});
$('rangeSelect').addEventListener('change',()=>loadSymbol(currentSymbol));
$('timeframeSelect').addEventListener('change',()=>{currentTimeframe=$('timeframeSelect').value;if(currentDailyBars.length){renderChart(aggregateBars(currentDailyBars,currentTimeframe),currentDailyBars);renderWatchlist();}else loadSymbol(currentSymbol);});
initCharts();renderWatchlist();loadSymbol(currentSymbol);
