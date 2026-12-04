/* JY Trading Terminal - client-side starter. No API key is embedded in this file. */
const $ = (id) => document.getElementById(id);
const STORAGE = { key: 'jytd_api_key', watch: 'jytd_watchlist', prefs: 'jytd_indicators', ma: 'jytd_ma_settings', rsi: 'jytd_rsi_settings', drawings: 'jytd_drawings' };
const DEFAULT_WATCHLIST = ['AAPL','MSFT','NVDA','AMZN','META','SPY'];
let watchlist = JSON.parse(localStorage.getItem(STORAGE.watch) || 'null') || DEFAULT_WATCHLIST;
let currentSymbol = 'AAPL';
let currentBars = [];
let currentDailyBars = [];
let currentTimeframe = 'daily';
let priceChart, rsiChart, candleSeries, volumeSeries, rsiSeries;
let maSeries = {};
let rsiAverageSeries, rsiOverLine, rsiUnderLine;
let cachedBars = new Map();
const DEFAULT_MAS = [{period:10,color:'#f6c85f',type:'sma',visible:true},{period:20,color:'#6fa8ff',type:'sma',visible:true},{period:40,color:'#c792ea',type:'sma',visible:true},{period:50,color:'#ff9f68',type:'sma',visible:false},{period:100,color:'#66d9e8',type:'sma',visible:false},{period:200,color:'#e6edf7',type:'sma',visible:true}];
let maSettings = JSON.parse(localStorage.getItem(STORAGE.ma)||'null') || DEFAULT_MAS.map(x=>({...x}));
let rsiSettings = JSON.parse(localStorage.getItem(STORAGE.rsi)||'null') || {length:14,average:14,averageType:'sma',overbought:70,oversold:30};
let drawingsBySymbol = JSON.parse(localStorage.getItem(STORAGE.drawings)||'{}');
let activeTool='cursor', pendingPoints=[], currentDrawing=null, undoStack=[], redoStack=[], selectedDrawingIndex=-1, dragState=null;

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
  maSettings.forEach((cfg,i)=>{maSeries[i]=priceChart.addSeries(LightweightCharts.LineSeries,{color:cfg.color,lineWidth:2,priceLineVisible:false,lastValueVisible:false,crosshairMarkerVisible:false});});
  maSeries.bb=priceChart.addSeries(LightweightCharts.LineSeries,{color:'#71839e',lineWidth:1,priceLineVisible:false,lastValueVisible:false,crosshairMarkerVisible:false});
  rsiChart = LightweightCharts.createChart($('rsiChart'),{...common,height:$('rsiChart').clientHeight,rightPriceScale:{borderColor:'#26364d'},timeScale:{visible:false,borderColor:'#26364d'},leftPriceScale:{visible:false}});
  rsiSeries = rsiChart.addSeries(LightweightCharts.LineSeries,{color:'#b58cff',lineWidth:2,priceLineVisible:false,lastValueVisible:true});
  rsiAverageSeries=rsiChart.addSeries(LightweightCharts.LineSeries,{color:'#f6c85f',lineWidth:2,priceLineVisible:false,lastValueVisible:false});
  rsiOverLine=rsiSeries.createPriceLine({price:rsiSettings.overbought,color:'#9b5965',lineWidth:1,lineStyle:2,axisLabelVisible:true,title:String(rsiSettings.overbought)});
  rsiUnderLine=rsiSeries.createPriceLine({price:rsiSettings.oversold,color:'#4e8c7a',lineWidth:1,lineStyle:2,axisLabelVisible:true,title:String(rsiSettings.oversold)});
  const resize = () => { priceChart.applyOptions({width:$('priceChart').clientWidth,height:$('priceChart').clientHeight}); rsiChart.applyOptions({width:$('rsiChart').clientWidth,height:$('rsiChart').clientHeight}); };
  new ResizeObserver(()=>{resize();resizeDrawingCanvas();drawSavedDrawings();}).observe($('priceChart')); new ResizeObserver(resize).observe($('rsiChart'));
  setupDrawingCanvas();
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

function averageNullable(values,period,type='sma'){const out=Array(values.length).fill(null),valid=[];values.forEach((v,i)=>{if(v!==null&&Number.isFinite(v))valid.push({v,i});});if(valid.length<period)return out;if(type==='ema'){const k=2/(period+1);let prev=valid.slice(0,period).reduce((a,x)=>a+x.v,0)/period;out[valid[period-1].i]=prev;for(let j=period;j<valid.length;j++){prev=valid[j].v*k+prev*(1-k);out[valid[j].i]=prev;}}else{for(let j=period-1;j<valid.length;j++){out[valid[j].i]=valid.slice(j-period+1,j+1).reduce((a,x)=>a+x.v,0)/period;}}return out;}

function renderChart(bars, dailyBars=currentDailyBars){
  if(!priceChart)return;currentBars=bars;currentDailyBars=dailyBars;const closes=bars.map(x=>x.close),a=atr(bars),adxValues=adx(bars),bb=bollinger(closes);
  candleSeries.setData(bars.map(({time,open,high,low,close})=>({time,open,high,low,close})));
  volumeSeries.setData(bars.map(x=>({time:x.time,value:x.volume,color:x.close>=x.open?'#20c99766':'#ff647c66'})));
  maSettings.forEach((cfg,i)=>{const values=cfg.type==='ema'?ema(closes,cfg.period):sma(closes,cfg.period);maSeries[i].applyOptions({visible:!!cfg.visible,color:cfg.color});maSeries[i].setData(points(values,bars));});
  maSeries.bb.applyOptions({visible:$('bbToggle').checked});maSeries.bb.setData(points(bb.upper,bars));
  const r=rsi(closes,rsiSettings.length),rAvg=averageNullable(r,rsiSettings.average,rsiSettings.averageType);
  rsiSeries.setData(points(r,bars));rsiAverageSeries.setData(points(rAvg.map((v,i)=>r.slice(0,i+1).filter(x=>x!==null).length>=rsiSettings.average?v:null),bars));
  $('rsiTitle').textContent=`RSI (${rsiSettings.length}) + ${rsiSettings.averageType.toUpperCase()} (${rsiSettings.average})`;
  priceChart.timeScale().fitContent();rsiChart.timeScale().fitContent();
  const last=bars.length-1,prev=bars.length-2,change=prev>=0?(bars[last].close/bars[prev].close-1)*100:0;
  $('quoteSymbol').textContent=currentSymbol;$('lastPrice').textContent=fmt(bars[last].close);$('dayChange').textContent=`${change>=0?'+':''}${fmt(change)}% vs prior close`;$('dayChange').style.color=change>=0?'var(--green)':'var(--red)';
  $('rsiValue').textContent=`RSI ${fmt(r[last],1)} · Avg ${fmt(rAvg[last],1)}`;const dailyWindow=dailyBars.slice(-252);
  $('quickStats').innerHTML=`<div><span>RSI (14)</span><b>${fmt(r[last],1)}</b></div><div><span>ATR (14)</span><b>${fmt(a[last])}</b></div><div><span>ADX (14)</span><b>${fmt(adxValues[last],1)}</b></div><div><span>52W high</span><b>${fmt(Math.max(...dailyWindow.map(x=>x.high)))}</b></div>`;
  $('quoteName').textContent=`${timeframeLabel()[0].toUpperCase()+timeframeLabel().slice(1)} price history`;
  $('chartMessage').textContent=`${bars.length} ${timeframeLabel()} candles · ${bars[0].time} to ${bars[last].time}`;
  renderMaSummary();resizeDrawingCanvas();drawSavedDrawings();
}
function renderMaSummary(){
  const host=$('maSummary');if(!host)return;host.innerHTML='';
  maSettings.forEach((cfg,i)=>{const row=document.createElement('label');row.className='ma-summary-item';row.innerHTML=`<input type="checkbox" data-ma-visible="${i}" ${cfg.visible?'checked':''}><span class="ma-color-dot" style="background:${cfg.color}"></span><span>MA ${cfg.period} ${cfg.type.toUpperCase()}</span>`;row.querySelector('input').addEventListener('change',e=>{maSettings[i].visible=e.target.checked;saveMaSettings();if(currentBars.length)renderChart(currentBars,currentDailyBars);});host.appendChild(row);});
}
function saveMaSettings(){localStorage.setItem(STORAGE.ma,JSON.stringify(maSettings));}
function openMaSettings(){const host=$('maSettingsRows');host.innerHTML='';maSettings.forEach((cfg,i)=>{const row=document.createElement('div');row.className='ma-setting-row';row.innerHTML=`<span>MA ${i+1}</span><label><input type="checkbox" data-ma-edit-visible="${i}" ${cfg.visible?'checked':''}> Show</label><input type="number" min="1" max="500" data-ma-period="${i}" value="${cfg.period}" title="Period"><div class="ma-type-color"><select data-ma-type="${i}"><option value="sma" ${cfg.type==='sma'?'selected':''}>SMA</option><option value="ema" ${cfg.type==='ema'?'selected':''}>EMA</option></select><input type="color" data-ma-color="${i}" value="${cfg.color}" aria-label="MA color"></div>`;host.appendChild(row);});$('indicatorDialog').showModal();}
function applyMaSettings(){maSettings=maSettings.map((cfg,i)=>({period:Math.max(1,Math.min(500,Number(document.querySelector(`[data-ma-period="${i}"]`).value)||cfg.period)),color:document.querySelector(`[data-ma-color="${i}"]`).value,type:document.querySelector(`[data-ma-type="${i}"]`).value,visible:document.querySelector(`[data-ma-edit-visible="${i}"]`).checked}));saveMaSettings();$('indicatorDialog').close();renderMaSummary();if(currentBars.length)renderChart(currentBars,currentDailyBars);}
function saveRsiSettings(){rsiSettings={length:Math.max(2,Math.min(100,Number($('rsiLengthInput').value)||14)),average:Math.max(1,Math.min(100,Number($('rsiAverageInput').value)||14)),averageType:$('rsiAverageType').value,overbought:Math.max(51,Math.min(99,Number($('rsiOverbought').value)||70)),oversold:Math.max(1,Math.min(49,Number($('rsiOversold').value)||30))};localStorage.setItem(STORAGE.rsi,JSON.stringify(rsiSettings));$('rsiDialog').close();if(rsiChart){if(rsiOverLine)rsiSeries.removePriceLine(rsiOverLine);if(rsiUnderLine)rsiSeries.removePriceLine(rsiUnderLine);rsiOverLine=rsiSeries.createPriceLine({price:rsiSettings.overbought,color:'#9b5965',lineWidth:1,lineStyle:2,axisLabelVisible:true,title:String(rsiSettings.overbought)});rsiUnderLine=rsiSeries.createPriceLine({price:rsiSettings.oversold,color:'#4e8c7a',lineWidth:1,lineStyle:2,axisLabelVisible:true,title:String(rsiSettings.oversold)});}if(currentBars.length)renderChart(currentBars,currentDailyBars);}
function openRsiSettings(){ $('rsiLengthInput').value=rsiSettings.length;$('rsiAverageInput').value=rsiSettings.average;$('rsiAverageType').value=rsiSettings.averageType;$('rsiOverbought').value=rsiSettings.overbought;$('rsiOversold').value=rsiSettings.oversold;$('rsiDialog').showModal(); }
function persistDrawings(){drawingsBySymbol[currentSymbol]=drawingsBySymbol[currentSymbol]||[];localStorage.setItem(STORAGE.drawings,JSON.stringify(drawingsBySymbol));}
function getDrawings(){return drawingsBySymbol[currentSymbol]||[];}
function snapshotDrawings(){undoStack.push(JSON.stringify(getDrawings()));if(undoStack.length>100)undoStack.shift();redoStack=[];}
function setTool(tool){activeTool=tool;pendingPoints=[];currentDrawing=null;dragState=null;document.querySelectorAll('[data-tool]').forEach(b=>b.classList.toggle('active',b.dataset.tool===tool));$('priceChart').classList.toggle('drawing-active',tool!=='cursor');$('priceChart').classList.toggle('select-active',tool==='select');const hint=$('drawingHint');if(hint)hint.textContent=tool==='fib'?'Trend Fib: click A (swing start), B (swing end), then C (retracement end). Select to move anchors or drag the drawing.':tool==='channel'?'Parallel channel: click two points for baseline, then a third point for channel width.':tool==='select'?'Select: click a drawing to select it; drag a handle to adjust an anchor or drag the line to move the whole drawing.':tool==='cursor'?'Pan mode: drag the chart to navigate.':`Drawing tool: ${tool}. Click on chart to place points.`;drawSavedDrawings();}
function setupDrawingCanvas(){const canvas=$('drawingCanvas');if(!canvas)return;canvas.addEventListener('pointerdown',onCanvasDown);canvas.addEventListener('pointermove',onCanvasMove);canvas.addEventListener('pointerup',onCanvasUp);canvas.addEventListener('pointercancel',onCanvasUp);priceChart.timeScale().subscribeVisibleTimeRangeChange(()=>drawSavedDrawings());}
function resizeDrawingCanvas(){const c=$('drawingCanvas');if(!c)return;const r=c.getBoundingClientRect(),dpr=window.devicePixelRatio||1;c.width=Math.max(1,Math.floor(r.width*dpr));c.height=Math.max(1,Math.floor(r.height*dpr));const ctx=c.getContext('2d');ctx.setTransform(dpr,0,0,dpr,0,0);drawSavedDrawings();}
function plotOffset(){const scale=priceChart.timeScale();const paneWidth=typeof scale.width==='function'?scale.width():Math.max(0,$('drawingCanvas').clientWidth-64);return Math.max(0,$('drawingCanvas').clientWidth-paneWidth);}
function pointFromEvent(e){const rect=$('drawingCanvas').getBoundingClientRect(),x=e.clientX-rect.left-plotOffset(),y=e.clientY-rect.top,time=priceChart.timeScale().coordinateToTime(x),price=candleSeries.coordinateToPrice(y);if(time==null||price==null||!Number.isFinite(price))return null;let t=typeof time==='string'?time:typeof time==='number'?time:`${time.year}-${String(time.month).padStart(2,'0')}-${String(time.day).padStart(2,'0')}`;return {time:t,price};}
function xy(point){const x=priceChart.timeScale().timeToCoordinate(point.time),y=candleSeries.priceToCoordinate(point.price);return x==null||y==null?null:{x:x+plotOffset(),y};}
function distToSegment(p,a,b){const dx=b.x-a.x,dy=b.y-a.y,l2=dx*dx+dy*dy;if(!l2)return Math.hypot(p.x-a.x,p.y-a.y);const t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/l2));return Math.hypot(p.x-(a.x+t*dx),p.y-(a.y+t*dy));}
function hitTestDrawing(x,y){const drawings=getDrawings(),p={x,y};for(let i=drawings.length-1;i>=0;i--){const d=drawings[i],pts=d.points.map(xy);if(pts.some(v=>!v))continue;for(let j=0;j<pts.length;j++){if(Math.hypot(x-pts[j].x,y-pts[j].y)<=10)return {index:i,pointIndex:j};}let hit=false;if(d.type==='horizontal')hit=Math.abs(y-pts[0].y)<=7;else if(d.type==='vertical')hit=Math.abs(x-pts[0].x)<=7;else if(['trend','ray','extended'].includes(d.type))hit=distToSegment(p,pts[0],pts[1])<=7;else if(d.type==='rectangle')hit=x>=Math.min(pts[0].x,pts[1].x)-5&&x<=Math.max(pts[0].x,pts[1].x)+5&&y>=Math.min(pts[0].y,pts[1].y)-5&&y<=Math.max(pts[0].y,pts[1].y)+5;else if(d.type==='freehand')hit=pts.slice(1).some((q,j)=>distToSegment(p,pts[j],q)<=7);else if(d.type==='channel')hit=distToSegment(p,pts[0],pts[1])<=7||distToSegment(p,pts[1],pts[2])<=7||distToSegment(p,pts[0],pts[2])<=7;else if(d.type==='fib'){const [a,b,c]=pts,delta=d.points[1].price-d.points[0].price;hit=d.levels.some(level=>{const py=candleSeries.priceToCoordinate(d.points[2].price+delta*level);return py!=null&&Math.abs(y-py)<=6&&x>=c.x-4;});}if(hit)return {index:i,pointIndex:-1};}return null;}
function moveDrawingFromSnapshot(snapshot,dx,dy){const scale=priceChart.timeScale();return snapshot.map(pt=>{const oldX=scale.timeToCoordinate(pt.time),oldY=candleSeries.priceToCoordinate(pt.price);if(oldX==null||oldY==null)return pt;const nt=scale.coordinateToTime(oldX+dx),np=candleSeries.coordinateToPrice(oldY+dy);if(nt==null||np==null)return pt;const time=typeof nt==='string'?nt:typeof nt==='number'?nt:`${nt.year}-${String(nt.month).padStart(2,'0')}-${String(nt.day).padStart(2,'0')}`;return {time,price:np};});}
function onCanvasDown(e){const rect=$('drawingCanvas').getBoundingClientRect(),cx=e.clientX-rect.left,cy=e.clientY-rect.top;
  if(activeTool==='cursor')return;
  if(activeTool==='select'){const hit=hitTestDrawing(cx,cy);selectedDrawingIndex=hit?hit.index:-1;if(hit){const d=getDrawings()[hit.index];dragState={index:hit.index,pointIndex:hit.pointIndex,startX:e.clientX,startY:e.clientY,original:JSON.parse(JSON.stringify(d.points))};$('drawingCanvas').setPointerCapture(e.pointerId);e.preventDefault();}drawSavedDrawings();return;}
  const p=pointFromEvent(e);if(!p)return;e.preventDefault();$('drawingCanvas').setPointerCapture(e.pointerId);if(activeTool==='freehand'){currentDrawing={type:'freehand',points:[p],color:'#f0c674'};return;}pendingPoints.push(p);const needed=activeTool==='fib'||activeTool==='channel'?3:activeTool==='horizontal'||activeTool==='vertical'?1:2;if(pendingPoints.length>=needed){snapshotDrawings();const d={id:`d${Date.now()}${Math.random().toString(16).slice(2,6)}`,type:activeTool,points:[...pendingPoints],color:activeTool==='fib'?'#e8bd65':'#69a7ff',levels:[0,0.236,0.382,0.5,0.618,0.786,1,1.272,1.414,1.618,2,2.618,3,3.618,4.236]};getDrawings().push(d);persistDrawings();pendingPoints=[];selectedDrawingIndex=getDrawings().length-1;drawSavedDrawings();}}
function onCanvasMove(e){if(dragState){const d=getDrawings()[dragState.index];if(!d)return;const dx=e.clientX-dragState.startX,dy=e.clientY-dragState.startY;if(dragState.pointIndex>=0){const base=dragState.original[dragState.pointIndex],baseX=priceChart.timeScale().timeToCoordinate(base.time),baseY=candleSeries.priceToCoordinate(base.price),nt=priceChart.timeScale().coordinateToTime(baseX+dx),np=candleSeries.coordinateToPrice(baseY+dy);if(nt!=null&&np!=null){const time=typeof nt==='string'?nt:typeof nt==='number'?nt:`${nt.year}-${String(nt.month).padStart(2,'0')}-${String(nt.day).padStart(2,'0')}`;d.points[dragState.pointIndex]={time,price:np};}}else d.points=moveDrawingFromSnapshot(dragState.original,dx,dy);drawSavedDrawings();return;}if(!currentDrawing)return;const p=pointFromEvent(e);if(p){if(currentDrawing.type==='freehand'){const last=currentDrawing.points[currentDrawing.points.length-1];if(!last||Math.abs(priceChart.timeScale().timeToCoordinate(p.time)-priceChart.timeScale().timeToCoordinate(last.time))>2||Math.abs(p.price-last.price)>0.01)currentDrawing.points.push(p);}drawSavedDrawings(currentDrawing);}}
function onCanvasUp(){if(dragState){persistDrawings();dragState=null;drawSavedDrawings();return;}if(currentDrawing){snapshotDrawings();getDrawings().push(currentDrawing);persistDrawings();currentDrawing=null;drawSavedDrawings();}}
function drawSavedDrawings(preview=null){const canvas=$('drawingCanvas');if(!canvas||!priceChart)return;const ctx=canvas.getContext('2d'),w=canvas.clientWidth,h=canvas.clientHeight;ctx.clearRect(0,0,w,h);const all=getDrawings();ctx.save();ctx.lineWidth=1.5;ctx.font='11px Inter, sans-serif';all.forEach((d,index)=>{const pts=d.points.map(xy);if(pts.some(x=>!x))return;const selected=index===selectedDrawingIndex;ctx.strokeStyle=d.color||'#69a7ff';ctx.fillStyle=d.color||'#69a7ff';ctx.beginPath();if(d.type==='horizontal'){ctx.moveTo(0,pts[0].y);ctx.lineTo(w,pts[0].y);}else if(d.type==='vertical'){ctx.moveTo(pts[0].x,0);ctx.lineTo(pts[0].x,h);}else if(['ray','extended','trend'].includes(d.type)){const [a,b]=pts;let x1=a.x,y1=a.y,x2=b.x,y2=b.y;if(d.type==='extended'||d.type==='ray'){const dx=x2-x1,dy=y2-y1;if(Math.abs(dx)>0.001){const left=d.type==='ray'?x1:0,right=w;y1=a.y+(left-x1)*dy/dx;y2=a.y+(right-x1)*dy/dx;x1=left;x2=right;}}ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);}else if(d.type==='rectangle'){ctx.rect(pts[0].x,pts[0].y,pts[1].x-pts[0].x,pts[1].y-pts[0].y);}else if(d.type==='freehand'){ctx.moveTo(pts[0].x,pts[0].y);pts.slice(1).forEach(q=>ctx.lineTo(q.x,q.y));}else if(d.type==='channel'){const [a,b,c]=pts,dx=b.x-a.x,dy=b.y-a.y,dist=((c.x-a.x)*(-dy)+(c.y-a.y)*dx)/(Math.hypot(dx,dy)||1),nx=-dy/(Math.hypot(dx,dy)||1)*dist,ny=dx/(Math.hypot(dx,dy)||1)*dist;ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.moveTo(a.x+nx,a.y+ny);ctx.lineTo(b.x+nx,b.y+ny);ctx.moveTo(a.x,a.y);ctx.lineTo(a.x+nx,a.y+ny);ctx.moveTo(b.x,b.y);ctx.lineTo(b.x+nx,b.y+ny);}else if(d.type==='fib'){const [a,b,c]=pts,delta=d.points[1].price-d.points[0].price;const levels=d.levels||[0,.236,.382,.5,.618,.786,1,1.272,1.414,1.618,2,2.618,3,3.618,4.236];const sorted=levels.map(level=>({level,y:candleSeries.priceToCoordinate(d.points[2].price+delta*level),price:d.points[2].price+delta*level})).filter(x=>x.y!=null).sort((x,y)=>x.y-y.y);ctx.save();ctx.globalAlpha=.16;for(let i=0;i<sorted.length-1;i++){ctx.fillStyle=i%2?'#6f8dbb':'#c5a15b';ctx.fillRect(c.x,sorted[i].y,w-c.x,sorted[i+1].y-sorted[i].y);}ctx.restore();ctx.setLineDash([4,3]);ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.moveTo(b.x,b.y);ctx.lineTo(c.x,c.y);ctx.setLineDash([]);sorted.forEach(item=>{ctx.beginPath();ctx.strokeStyle=d.color||'#e8bd65';ctx.moveTo(c.x,item.y);ctx.lineTo(w-2,item.y);ctx.stroke();ctx.fillStyle=d.color||'#e8bd65';ctx.fillText(`${item.level.toFixed(3)} (${fmt(item.price)})`,Math.max(c.x+5,w-130),item.y-4);});}ctx.stroke();if(d.type==='rectangle'){ctx.fillStyle='rgba(105,167,255,.08)';ctx.fill();}if(selected){ctx.fillStyle='#ffffff';pts.forEach(q=>{ctx.beginPath();ctx.arc(q.x,q.y,4,0,Math.PI*2);ctx.fill();ctx.strokeStyle=d.color||'#69a7ff';ctx.stroke();});}});if(preview){const pts=preview.points.map(xy);if(pts.length&&pts.every(Boolean)){ctx.strokeStyle=preview.color||'#f0c674';ctx.beginPath();ctx.moveTo(pts[0].x,pts[0].y);pts.slice(1).forEach(q=>ctx.lineTo(q.x,q.y));ctx.stroke();}}ctx.restore();}
function undoDrawing(){const a=getDrawings();if(!a.length)return;redoStack.push(JSON.stringify(a));a.pop();persistDrawings();selectedDrawingIndex=-1;drawSavedDrawings();}
function redoDrawing(){const snap=redoStack.pop();if(!snap)return;undoStack.push(JSON.stringify(getDrawings()));drawingsBySymbol[currentSymbol]=JSON.parse(snap);persistDrawings();drawSavedDrawings();}
function clearDrawings(){if(!getDrawings().length)return;if(!confirm(`Delete all drawings for ${currentSymbol}?`))return;snapshotDrawings();drawingsBySymbol[currentSymbol]=[];selectedDrawingIndex=-1;persistDrawings();drawSavedDrawings();}

async function loadSymbol(symbol){symbol=symbol.trim().toUpperCase();if(!/^[A-Z0-9.\-]{1,20}$/.test(symbol)){alert('Enter a valid ticker symbol.');return;}currentSymbol=symbol;$('symbolInput').value=symbol;$('quoteSymbol').textContent=symbol;$('chartMessage').textContent=`Loading ${timeframeLabel()} candles…`;$('loadBtn').disabled=true;
  try{const dailyBars=await fetchBars(symbol);cachedBars.set(symbol,dailyBars);const bars=aggregateBars(dailyBars,currentTimeframe);renderChart(bars,dailyBars);$('connectionStatus').textContent=localStorage.getItem(STORAGE.key)?'Twelve Data connected':'Demo data';$('connectionStatus').style.color=localStorage.getItem(STORAGE.key)?'var(--green)':'var(--gold)';renderWatchlist();}
  catch(err){$('chartMessage').textContent=`Data error: ${err.message}`;$('connectionStatus').textContent='Data error';console.error(err);}
  finally{$('loadBtn').disabled=false;}}
function renderWatchlist(){ $('watchlist').innerHTML='';watchlist.forEach(sym=>{const b=document.createElement('button');b.className='watch-item'+(sym===currentSymbol?' active':'');b.innerHTML=`<span>${sym}</span><span>${timeframeLabel()[0].toUpperCase()+timeframeLabel().slice(1)}</span>`;b.onclick=()=>loadSymbol(sym);$('watchlist').appendChild(b);});localStorage.setItem(STORAGE.watch,JSON.stringify(watchlist));}
async function scanWatchlist(){const body=$('screenerBody');body.innerHTML='<tr><td colspan="7" class="empty">Scanning…</td></tr>';const rows=[];for(const sym of watchlist){try{const bars=cachedBars.get(sym)||await fetchBars(sym);cachedBars.set(sym,bars);const c=bars.map(x=>x.close),last=bars.length-1,rv=rsi(c)[last],av=adx(bars)[last],ma40=sma(c,40)[last],high=Math.max(...bars.slice(-252).map(x=>x.high)),dist=(bars[last].close/high-1)*100;let label='Neutral',cls='neutral';if(Number.isFinite(rv)&&rv<71&&bars[last].close>ma40&&dist>-5){label='Trend watch';cls='watch';}if(Number.isFinite(rv)&&rv<71&&bars[last].close>ma40&&dist>-1){label='Breakout watch';cls='bull';}rows.push(`<tr><td>${sym}</td><td>${fmt(bars[last].close)}</td><td>${fmt(rv,1)}</td><td>${fmt(av,1)}</td><td>${fmt(ma40)}</td><td>${fmt(dist,1)}%</td><td><span class="signal ${cls}">${label}</span></td></tr>`);}catch(e){rows.push(`<tr><td>${sym}</td><td colspan="6" class="muted">${e.message}</td></tr>`);}}
 body.innerHTML=rows.join('')||'<tr><td colspan="7" class="empty">No symbols in watchlist.</td></tr>';}

$('loadBtn').addEventListener('click',()=>loadSymbol($('symbolInput').value));$('symbolInput').addEventListener('keydown',e=>{if(e.key==='Enter')loadSymbol($('symbolInput').value)});
$('addSymbolBtn').addEventListener('click',()=>{const s=prompt('Ticker to add (example: AMD)');if(!s)return;const sym=s.trim().toUpperCase();if(!/^[A-Z0-9.\-]{1,20}$/.test(sym))return alert('Invalid ticker.');if(!watchlist.includes(sym))watchlist.push(sym);renderWatchlist();});
$('scanBtn').addEventListener('click',scanWatchlist);$('indicatorSettingsBtn').addEventListener('click',openMaSettings);$('saveMaBtn').addEventListener('click',applyMaSettings);$('resetMaBtn').addEventListener('click',()=>{maSettings=DEFAULT_MAS.map(x=>({...x}));openMaSettings();});$('bbToggle').addEventListener('change',()=>{if(currentBars.length)renderChart(currentBars,currentDailyBars)});$('rsiSettingsBtn').addEventListener('click',openRsiSettings);$('saveRsiBtn').addEventListener('click',saveRsiSettings);document.querySelectorAll('[data-tool]').forEach(b=>b.addEventListener('click',()=>setTool(b.dataset.tool)));$('undoDrawingBtn').addEventListener('click',undoDrawing);$('redoDrawingBtn').addEventListener('click',redoDrawing);$('clearDrawingsBtn').addEventListener('click',clearDrawings);
$('settingsBtn').addEventListener('click',()=>{$('apiKeyInput').value=localStorage.getItem(STORAGE.key)||'';$('settingsDialog').showModal();});
$('saveKeyBtn').addEventListener('click',()=>{const k=$('apiKeyInput').value.trim();if(!k)return alert('Paste your API key first.');localStorage.setItem(STORAGE.key,k);$('settingsDialog').close();loadSymbol(currentSymbol);});
$('clearKeyBtn').addEventListener('click',()=>{localStorage.removeItem(STORAGE.key);$('apiKeyInput').value='';$('settingsDialog').close();loadSymbol(currentSymbol);});
$('rangeSelect').addEventListener('change',()=>loadSymbol(currentSymbol));
$('timeframeSelect').addEventListener('change',()=>{currentTimeframe=$('timeframeSelect').value;if(currentDailyBars.length){renderChart(aggregateBars(currentDailyBars,currentTimeframe),currentDailyBars);renderWatchlist();}else loadSymbol(currentSymbol);});
initCharts();renderMaSummary();renderWatchlist();loadSymbol(currentSymbol);
