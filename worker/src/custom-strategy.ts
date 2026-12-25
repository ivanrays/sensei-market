import { atr, bollinger, ema, rsi } from "../../src/core/market/indicators";
import type { Candle, StrategySignal, Timeframe } from "../../src/core/market/types";

type Direction = "CALL" | "PUT" | "WAIT";
type Rule = { indicator?: string; operator?: string; value?: string; period?: number; weight?: number; timeframe?: string | number; signalMode?: string; source?: string; group?: string; params?: string };
type Config = Record<string, any> & { rules?: Rule[] };
type RuleResult = { direction: Direction; pass: boolean; reason: string; filterOnly?: boolean };
const TIMEFRAME_SECONDS: Record<string, number> = {
  "5s": 5, "10s": 10, "15s": 15, "30s": 30, "1m": 60, "2m": 120,
  "3m": 180, "5m": 300, "10m": 600, "15m": 900, "30m": 1800,
  "1h": 3600, "4h": 14400, "1d": 86400
};
const OPERATORS: Record<string, Set<string>> = {
  price: new Set(["above","below","crossUp","crossDown","rising","falling"]),
  vwap: new Set(["above","below","crossUp","crossDown"]),
  alligator: new Set(["signal","crossUp","crossDown","rising","falling"]),
  supertrend: new Set(["signal","crossUp","crossDown","above","below"]),
  parabolicSar: new Set(["signal","crossUp","crossDown","above","below"]),
  ichimoku: new Set(["signal","crossUp","crossDown","above","below"]),
  sma: new Set(["above","below","trend","crossUp","crossDown","rising","falling"]),
  ema: new Set(["above","below","crossUp","crossDown","rising","falling"]),
  wma: new Set(["above","below","crossUp","crossDown","rising","falling"]),
  hma: new Set(["above","below","crossUp","crossDown","rising","falling"]),
  dema: new Set(["above","below","crossUp","crossDown","rising","falling"]),
  tema: new Set(["above","below","crossUp","crossDown","rising","falling"]),
  rsi: new Set(["signal","above","below","turnsUp","turnsDown"]),
  stochastic: new Set(["signal","crossUp","crossDown","levelCross","levelCrossUp","levelCrossDown","turnsUp","turnsDown","above","below"]),
  stochRsi: new Set(["signal","crossUp","crossDown","turnsUp","turnsDown"]),
  mfi: new Set(["signal","above","below","turnsUp","turnsDown"]),
  macd: new Set(["signal","above","below","crossUp","crossDown","rising","falling"]),
  awesome: new Set(["signal","above","below","rising","falling"]),
  momentum: new Set(["signal","above","below","rising","falling"]),
  roc: new Set(["signal","above","below","rising","falling"]),
  cci: new Set(["signal","above","below","turnsUp","turnsDown"]),
  williams: new Set(["signal","above","below","turnsUp","turnsDown"]),
  adx: new Set(["above","rising","falling","signal"]),
  vortex: new Set(["signal","crossUp","crossDown","rising","falling"]),
  bollinger: new Set(["signal","above","below"]),
  keltner: new Set(["signal","above","below"]),
  donchian: new Set(["signal","above","below"]),
  atr: new Set(["above","below","rising","falling"]),
  stddev: new Set(["above","below","rising","falling"]),
  obv: new Set(["signal","crossUp","crossDown","rising","falling"]),
  volume: new Set(["above","rising","signal"]),
  tickRate: new Set(["above","rising","signal"]),
  tickAcceleration: new Set(["above","rising","signal"]),
  chartPattern: new Set(["signal"]),
  doubleTopBottom: new Set(["signal"]),
  headShoulders: new Set(["signal"]),
  triangleWedge: new Set(["signal"]),
  flagPennant: new Set(["signal"]),
  channelPattern: new Set(["signal"]),
  cupHandle: new Set(["signal"]),
  diamondPattern: new Set(["signal"]),
  candlePattern: new Set(["signal"]),
  candleSequence: new Set(["signal"]),
  heikenAshi: new Set(["signal"]),
  support: new Set(["signal","above","below"]),
  pivot: new Set(["signal","above","below"]),
  fractals: new Set(["signal"]),
  zigzag: new Set(["signal"]),
  trendline: new Set(["signal","above","below"]),
  retest: new Set(["signal"]),
  falseBreakout: new Set(["signal"]),
  liquidity: new Set(["signal"]),
  orderBlock: new Set(["signal"]),
  marketRegime: new Set(["signal"]),
  breakout: new Set(["signal","above","below"]),
  mtfTrend: new Set(["signal","rising","falling"]),
  payout: new Set(["above"]),
};
const SUPPORTED_PATTERNS = new Set([
  "pinbar","engulfing","doji","hammer","marubozu","morningEvening",
  "threeSoldiersCrows","insideOutside","doubleTopBottom","doubleTop","doubleBottom","tripleTop","tripleBottom",
  "headShoulders","inverseHeadShoulders","triangle","triangleWedge","ascendingTriangle","descendingTriangle","risingWedge","fallingWedge",
  "channelPattern","bullChannel","bearChannel","rectangle","flagPennant","pennant","cupHandle","invertedCupHandle",
  "roundingBottom","roundingTop","diamondPattern","trendChange","breakoutRetest","falseBreakout","liquiditySweep","orderBlock","heikenReversal"
]);
const ALLOWED_SIGNAL_MODES = new Set(["auto","confirmBuy","confirmSell","filterOnly","reversal"]);
const SUPPORTED_SOURCES = new Set(["close","open","high","low","hl2","ohlc4","ticks"]);

export function customStrategyEngineSupport(raw: unknown): { supported: boolean; reason: string | null } {
  if (!raw || typeof raw !== "object") return { supported: false, reason: "CUSTOM_STRATEGY_CONFIG_MISSING" };
  const config = raw as Config;
  if (!Array.isArray(config.rules) || config.rules.length < 1 || config.rules.length > 30) return { supported: false, reason: "CUSTOM_STRATEGY_RULES_REQUIRED" };
  const seconds = Number(config.timeframe);
  if (!Number.isFinite(seconds) || !Object.values(TIMEFRAME_SECONDS).includes(seconds)) return { supported: false, reason: "CUSTOM_STRATEGY_TIMEFRAME_UNSUPPORTED" };
  const mtf=String(config.mtf||"off");
  if(mtf!=="off"){
    const mtfSeconds=mtf==="2x"?seconds*2:mtf==="5x"?seconds*5:Number(TIMEFRAME_SECONDS[mtf]||0);
    if(!mtfSeconds||mtfSeconds<=seconds||mtfSeconds%seconds!==0)return {supported:false,reason:"CUSTOM_STRATEGY_MTF_TIMEFRAME_UNSUPPORTED"};
  }
  if (config.usesAi === true || config.newsFilter === true) return { supported: false, reason: "CUSTOM_STRATEGY_EXTERNAL_FILTER_NOT_SUPPORTED" };
  if (!["any","asia","london","newyork","overlap"].includes(String(config.session || "any"))) return { supported: false, reason: "CUSTOM_STRATEGY_SESSION_NOT_SUPPORTED" };
  if (!["off","confirm","required"].includes(String(config.tickAcceleration || "off"))) return { supported: false, reason: "CUSTOM_STRATEGY_TICK_FILTER_NOT_SUPPORTED" };
  if (!["any","trend","range","impulse","lowvol","highvol"].includes(String(config.regime || "any"))) return { supported: false, reason: "CUSTOM_STRATEGY_REGIME_NOT_SUPPORTED" };
  if (!["any","normal","expanding","high","low"].includes(String(config.volatility || "any"))) return { supported: false, reason: "CUSTOM_STRATEGY_VOLATILITY_NOT_SUPPORTED" };
  if (!["off","with","counter","adaptive"].includes(String(config.trendFilter || "off"))) return { supported: false, reason: "CUSTOM_STRATEGY_TREND_FILTER_NOT_SUPPORTED" };
  if (!["all","any","score","groups"].includes(String(config.logic || "score"))) return { supported: false, reason: "CUSTOM_STRATEGY_LOGIC_NOT_SUPPORTED" };
  if (!["both","buy","sell","call","put"].includes(String(config.direction || "both"))) return { supported: false, reason: "CUSTOM_STRATEGY_DIRECTION_NOT_SUPPORTED" };
  if (!["all","live","otc"].includes(String(config.marketType || "all"))) return { supported: false, reason: "CUSTOM_STRATEGY_MARKET_TYPE_NOT_SUPPORTED" };
  if(!["selected","all","custom"].includes(String(config.assetMode||"selected")))return {supported:false,reason:"CUSTOM_STRATEGY_ASSET_SELECTION_NOT_SUPPORTED"};
  if(String(config.assetMode)==="custom"&&(!Array.isArray(config.assets)||!config.assets.length||config.assets.length>120||config.assets.some((asset:any)=>!/^#?[A-Z0-9][A-Z0-9._-]{0,119}$/i.test(String(asset)))))return {supported:false,reason:"CUSTOM_STRATEGY_CUSTOM_ASSETS_INVALID"};
  const candleOffset=Number(config.candleOffset ?? (config.candleMode==="current"?0:-1));
  if(![0,-1,-2].includes(candleOffset))return {supported:false,reason:"CUSTOM_STRATEGY_CANDLE_OFFSET_NOT_SUPPORTED"};
  for (const rule of config.rules) {
    const indicator = String(rule?.indicator || "");
    if (!OPERATORS[indicator]) return { supported: false, reason: "CUSTOM_STRATEGY_INDICATOR_NOT_SUPPORTED:" + (indicator || "unknown") };
    if (!OPERATORS[indicator].has(String(rule?.operator || "signal"))) return { supported: false, reason: "CUSTOM_STRATEGY_OPERATOR_NOT_SUPPORTED:" + indicator + ":" + String(rule?.operator || "signal") };
    if (!ALLOWED_SIGNAL_MODES.has(String(rule?.signalMode || "auto"))) return { supported: false, reason: "CUSTOM_STRATEGY_SIGNAL_MODE_NOT_SUPPORTED" };
    if (rule?.source && !SUPPORTED_SOURCES.has(String(rule.source))) return { supported: false, reason: "CUSTOM_STRATEGY_PRICE_SOURCE_NOT_SUPPORTED:" + rule.source };
    const parsedRuleParams=rule?.params?parseRuleParams(rule.params):null;
    const tf = String(indicator==="mtfTrend"?(parsedRuleParams?.higherTf||rule?.timeframe||"current"):(rule?.timeframe||"current")).toLowerCase();
    const ruleSeconds=tf==="current"||tf==="same"||tf==="same_tf"||tf==="analysis"?seconds:tf==="2x"?seconds*2:tf==="5x"?seconds*5:Number(TIMEFRAME_SECONDS[tf]||Number(tf));
    if(!ruleSeconds||ruleSeconds<seconds||ruleSeconds%seconds!==0||(indicator!=="mtfTrend"&&!Object.values(TIMEFRAME_SECONDS).includes(ruleSeconds)))return {supported:false,reason:"CUSTOM_STRATEGY_MULTI_TIMEFRAME_RULE_NOT_SUPPORTED"};
    if (rule?.params) {
      if (indicator === "candleSequence") {
        try { const parsed=JSON.parse(rule.params); if (!Array.isArray(parsed?.candles)) return { supported:false,reason:"CUSTOM_STRATEGY_SEQUENCE_PARAMS_INVALID" }; }
        catch { return { supported: false, reason: "CUSTOM_STRATEGY_RULE_PARAMS_INVALID" }; }
      } else {
        const params=parseRuleParams(rule.params);
        if (!params || !paramsCompatible(rule,params)) return { supported:false,reason:"CUSTOM_STRATEGY_RULE_PARAMS_NOT_SUPPORTED:"+indicator };
      }
    }
  }
  const patterns = Array.isArray(config.patterns) ? config.patterns : [];
  const unsupportedPattern = patterns.find((item) => !SUPPORTED_PATTERNS.has(String(item)));
  if (unsupportedPattern) return { supported: false, reason: "CUSTOM_STRATEGY_PATTERN_NOT_SUPPORTED:" + String(unsupportedPattern) };
  if (config.logic === "groups" && config.rules.some((rule) => !String(rule.group || "").trim())) return { supported: false, reason: "CUSTOM_STRATEGY_GROUP_LABEL_REQUIRED" };
  if (config.patternSettings) {
    const ps=config.patternSettings;
    if (ps.role && !["confirm","primary","filter"].includes(ps.role)) return { supported: false, reason: "CUSTOM_STRATEGY_PATTERN_ROLE_NOT_SUPPORTED" };
    if (ps.searchMode && !["auto","strict","soft"].includes(ps.searchMode)) return { supported:false,reason:"CUSTOM_STRATEGY_PATTERN_SEARCH_MODE_NOT_SUPPORTED" };
    if (ps.confirmation && !["breakout","retest","reversal","any"].includes(ps.confirmation)) return { supported:false,reason:"CUSTOM_STRATEGY_PATTERN_CONFIRMATION_NOT_SUPPORTED" };
    if (ps.lookback!=null&&(Number(ps.lookback)<10||Number(ps.lookback)>100)) return {supported:false,reason:"CUSTOM_STRATEGY_PATTERN_LOOKBACK_NOT_SUPPORTED"};
    if (ps.touches!=null&&(Number(ps.touches)<2||Number(ps.touches)>6)) return {supported:false,reason:"CUSTOM_STRATEGY_PATTERN_TOUCHES_NOT_SUPPORTED"};
    if (ps.tolerance!=null&&(Number(ps.tolerance)<5||Number(ps.tolerance)>80)) return {supported:false,reason:"CUSTOM_STRATEGY_PATTERN_TOLERANCE_NOT_SUPPORTED"};
    if (ps.strength!=null&&(Number(ps.strength)<40||Number(ps.strength)>95)) return {supported:false,reason:"CUSTOM_STRATEGY_PATTERN_STRENGTH_NOT_SUPPORTED"};
  }
  return { supported: true, reason: null };
}

function timeframeForSeconds(seconds:number):Timeframe|null{
  const entry=Object.entries(TIMEFRAME_SECONDS).find(([,value])=>value===seconds);
  return (entry?.[0] as Timeframe|undefined)??null;
}
function resampleCandles(candles:Candle[],sourceSeconds:number,targetSeconds:number):Candle[]{
  if(targetSeconds===sourceSeconds)return candles;
  if(targetSeconds<sourceSeconds||targetSeconds%sourceSeconds!==0)return [];
  const targetMs=targetSeconds*1000,sourceMs=sourceSeconds*1000,groups=new Map<number,Candle>();
  for(const candle of candles){
    const bucket=Math.floor(candle.timestamp/targetMs)*targetMs,previous=groups.get(bucket);
    if(previous){previous.high=Math.max(previous.high,candle.high);previous.low=Math.min(previous.low,candle.low);previous.close=candle.close;previous.volume+=candle.volume;previous.tickCount+=candle.tickCount;}
    else groups.set(bucket,{...candle,timeframe:timeframeForSeconds(targetSeconds)??candle.timeframe,timestamp:bucket,isClosed:false});
  }
  const lastSourceEnd=candles[candles.length-1]?.timestamp+sourceMs;
  return [...groups.values()].filter(c=>c.timestamp>=candles[0].timestamp&&c.timestamp+targetMs<=lastSourceEnd).map(c=>({...c,isClosed:true}));
}
function strategyTargetSeconds(value:string|number|undefined,baseSeconds:number):number{
  const raw=String(value??"current").toLowerCase();
  if(["current","same","same_tf","analysis",""].includes(raw))return baseSeconds;
  if(raw==="2x")return baseSeconds*2;if(raw==="5x")return baseSeconds*5;
  return Number(TIMEFRAME_SECONDS[raw]||Number(raw)||0);
}
function periodOf(rule: Rule, fallback = 14): number { return Math.max(2, Math.min(300, Math.round(Number(rule.period) || fallback))); }
function parseRuleParams(raw:string):Record<string,string>|null{
  const result:Record<string,string>={};
  for(const item of raw.split(",")){const index=item.indexOf("=");if(index<1)return null;const key=item.slice(0,index).trim(),value=item.slice(index+1).trim();if(!key||!value)return null;result[key]=value;}
  return result;
}
function paramsCompatible(rule:Rule,params:Record<string,string>):boolean{
  const indicator=String(rule.indicator||""),period=String(periodOf(rule));
  const expected:Record<string,string>={
    ...(indicator==="price"?{source:String(rule.source||"close")}:{})
  };
  if(["sma","ema","wma","hma","dema","tema","momentum","roc","cci","williams","obv","stddev"].includes(indicator))expected.period=period;
  if(indicator==="rsi"){const nums=String(rule.value||"30 / 70").match(/-?\d+(?:\.\d+)?/g)?.map(Number)||[30,70];expected.period=period;expected.buyBelow=String(nums[0]??30);expected.sellAbove=String(nums[1]??70);}
  if(indicator==="vwap")expected.session="current";
  if(indicator==="alligator"){expected.jaw="13";expected.teeth="8";expected.lips="5";expected.jawShift="8";expected.teethShift="5";expected.lipsShift="3";}
  if(indicator==="supertrend"){expected.atr="10";expected.multiplier="3";}
  if(indicator==="parabolicSar"){expected.step="0.02";expected.max="0.2";}
  if(indicator==="ichimoku"){expected.tenkan="9";expected.kijun="26";expected.senkou="52";}
  if(indicator==="pivot")expected.lookback=period;
  if(indicator==="fractals"){expected.left="2";expected.right="2";}
  if(indicator==="zigzag"){expected.depth="12";expected.deviation="5";}
  if(indicator==="trendline"){expected.lookback="50";expected.touches="2";}
  if(indicator==="retest"){expected.lookback="100";expected.tolerance="0.1%";}
  if(indicator==="falseBreakout"){expected.lookback="100";expected.returnInside="true";}
  if(indicator==="liquidity"){expected.lookback="50";expected.sweep="true";}
  if(indicator==="orderBlock"){expected.lookback="80";expected.mitigation="true";}
  if(indicator==="marketRegime"){expected.trendMin="60";expected.rangeMax="40";}

  if(indicator==="stochastic"){const nums=String(rule.value||"20 / 80").match(/-?\d+(?:\.\d+)?/g)?.map(Number)||[20,80];expected.k=period;expected.d="3";expected.smooth="3";expected.buyBelow=String(nums[0]??20);expected.sellAbove=String(nums[1]??80);expected.buyMaxK="30";expected.sellMinK="70";}
  if(indicator==="stochRsi"){expected.rsi=period;expected.k="3";expected.d="3";}
  if(indicator==="mfi")expected.period=period;
  if(indicator==="macd"){expected.fast="12";expected.slow="26";expected.signal="9";}
  if(indicator==="awesome"){expected.fast="5";expected.slow="34";}
  if(indicator==="adx"){expected.period=period;expected.di="true";}
  if(indicator==="vortex")expected.period=period;
  if(indicator==="bollinger"){expected.period=period;expected.deviation="2";}
  if(indicator==="keltner"){expected.ema=period;expected.atr="10";expected.multiplier="2";}
  if(indicator==="donchian")expected.lookback=period;
  if(indicator==="atr"){expected.period=period;expected.compare="avg";}
  if(indicator==="volume"){expected.period=period;expected.multiplier="1.5";}
  if(indicator==="tickRate"){expected.window=period;expected.multiplier="1.3";}
  if(indicator==="tickAcceleration"){expected.window=period;expected.multiplier="1.8";}
  if(indicator==="support"){expected.lookback="100";expected.touch="2";expected.tolerance="0.1%";}
  if(indicator==="candlePattern"){expected.engulfing="true";expected.doji="true";expected.stars="true";expected.pinbar="true";expected.hammer="true";expected.marubozu="true";expected.dojiFilter="true";}
  if(indicator==="chartPattern"){expected.lookback="100";expected.tolerance="25";expected.confirmation="any";}
  if(indicator==="doubleTopBottom"){expected.lookback="100";expected.tolerance="25";expected.touches="2";}
  if(indicator==="headShoulders"){expected.lookback="100";expected.shoulderTolerance="30";}
  if(indicator==="triangleWedge"){expected.lookback="100";expected.tolerance="25";}
  if(indicator==="flagPennant"){expected.lookback="60";expected.pole="impulse";expected.channel="compact";}
  if(indicator==="channelPattern"){expected.lookback="80";expected.touches="2";}
  if(indicator==="cupHandle"){expected.lookback="100";expected.handleMax="30";}
  if(indicator==="diamondPattern"){expected.lookback="100";expected.expansion="true";expected.compression="true";}

  if(indicator==="breakout"){expected.lookback="100";expected.retest="false";}
  if(indicator==="heikenAshi")expected.period=period;
  if(indicator==="mtfTrend"){expected.higherTf="5x";expected.strength="60";}
  if(indicator==="payout")expected.min=String(numericValue(rule.value,75));
  return Object.entries(params).every(([key,value])=>indicator==="tickAcceleration"&&key==="multiplier"?Number(value)>=1&&Number(value)<=5:expected[key]!==undefined&&expected[key]===value);
}
function sourceValues(candles: Candle[], source = "close"): number[] {
  return candles.map((c) => source === "open" ? c.open : source === "high" ? c.high : source === "low" ? c.low
    : source === "hl2" ? (c.high + c.low) / 2 : source === "ohlc4" ? (c.open + c.high + c.low + c.close) / 4
    : source === "ticks" ? c.tickCount : c.close);
}
function mean(values: number[]): number | null { return values.length ? values.reduce((a,b)=>a+b,0)/values.length : null; }
function sma(values: number[], p: number): number | null { return values.length < p ? null : mean(values.slice(-p)); }
function wma(values: number[], p: number): number | null {
  if (values.length < p) return null;
  const sample=values.slice(-p); const denominator=p*(p+1)/2;
  return sample.reduce((sum,value,index)=>sum+value*(index+1),0)/denominator;
}
function stddev(values:number[],p:number):number|null {
  if(values.length<p)return null; const sample=values.slice(-p); const m=mean(sample)!;
  return Math.sqrt(mean(sample.map(v=>(v-m)**2))!);
}
function movingAverage(values:number[], kind:string,p:number):number|null {
  if(kind==="sma")return sma(values,p);
  if(kind==="wma")return wma(values,p);
  if(kind==="ema")return ema(values,p);
  if(kind==="dema"||kind==="tema"){
    const e1=ema(values,p); if(e1==null)return null;
    const series:number[]=[]; for(let i=p;i<=values.length;i++){const e=ema(values.slice(0,i),p);if(e!=null)series.push(e);}
    const e2=ema(series,p); if(e2==null)return null;
    if(kind==="dema")return 2*e1-e2;
    const e3Series:number[]=[]; for(let i=p;i<=series.length;i++){const e=ema(series.slice(0,i),p);if(e!=null)e3Series.push(e);}
    const e3=ema(e3Series,p); return e3==null?null:3*e1-3*e2+e3;
  }
  if(kind==="hma"){
    const half=Math.max(2,Math.floor(p/2)), root=Math.max(2,Math.floor(Math.sqrt(p)));
    const transformed:number[]=[];
    for(let i=p;i<=values.length;i++){const slice=values.slice(0,i);const a=wma(slice,half),b=wma(slice,p);if(a!=null&&b!=null)transformed.push(2*a-b);}
    return wma(transformed,root);
  }
  return null;
}
function numericValue(value: unknown, fallback: number): number {
  const match=String(value??"").match(/-?\d+(?:\.\d+)?/); const parsed=match?Number(match[0]):NaN;
  return Number.isFinite(parsed)?parsed:fallback;
}
function thresholds(value:string|undefined, low:number, high:number):[number,number]{
  const nums=String(value||"").match(/-?\d+(?:\.\d+)?/g)?.map(Number)||[];return [nums[0]??low,nums[1]??high];
}
function compareDirection(value:number, reference:number):Direction{return value>reference?"CALL":value<reference?"PUT":"WAIT";}
function crossover(nowA:number,nowB:number,prevA:number,prevB:number):Direction{
  return prevA<=prevB&&nowA>nowB?"CALL":prevA>=prevB&&nowA<nowB?"PUT":"WAIT";
}
function stochastic(candles:Candle[],p:number):number|null{
  if(candles.length<p)return null;const t=candles.slice(-p);const hi=Math.max(...t.map(c=>c.high)),lo=Math.min(...t.map(c=>c.low));
  return hi===lo?50:100*(t[t.length-1].close-lo)/(hi-lo);
}
function stochasticCandleState(candles:Candle[],p:number):{k:number;d:number;previousK:number;previousD:number}|null{
  if(candles.length<p+4)return null;
  const raw:number[]=[];
  for(let end=p;end<=candles.length;end++){
    const sample=candles.slice(end-p,end),hi=Math.max(...sample.map(c=>c.high)),lo=Math.min(...sample.map(c=>c.low));
    raw.push(hi===lo?50:100*(sample[sample.length-1].close-lo)/(hi-lo));
  }
  const smooth:number[]=[];
  for(let i=2;i<raw.length;i++)smooth.push((raw[i]+raw[i-1]+raw[i-2])/3);
  const dSeries:number[]=[];
  for(let i=2;i<smooth.length;i++)dSeries.push((smooth[i]+smooth[i-1]+smooth[i-2])/3);
  if(smooth.length<2||dSeries.length<2)return null;
  return {k:smooth[smooth.length-1],d:dSeries[dSeries.length-1],previousK:smooth[smooth.length-2],previousD:dSeries[dSeries.length-2]};
}
function rsiSeries(values:number[],p:number):number[]{
  const out:number[]=[];for(let i=p+1;i<=values.length;i++){const v=rsi(values.slice(0,i),p);if(v!=null)out.push(v);}return out;
}
function cci(candles:Candle[],p:number):number|null{
  if(candles.length<p)return null;const t=candles.slice(-p).map(c=>(c.high+c.low+c.close)/3),m=mean(t)!;
  const md=mean(t.map(v=>Math.abs(v-m)))!;return md===0?0:(t[t.length-1]-m)/(0.015*md);
}
function williams(candles:Candle[],p:number):number|null{
  if(candles.length<p)return null;const t=candles.slice(-p),hi=Math.max(...t.map(c=>c.high)),lo=Math.min(...t.map(c=>c.low));
  return hi===lo?-50:-100*(hi-t[t.length-1].close)/(hi-lo);
}
function mfi(candles:Candle[],p:number):number|null{
  if(candles.length<=p)return null;let positive=0,negative=0;
  for(let i=candles.length-p;i<candles.length;i++){
    const current=candles[i],previous=candles[i-1],tp=(current.high+current.low+current.close)/3,ptp=(previous.high+previous.low+previous.close)/3;
    const flow=tp*Math.max(0,current.volume||current.tickCount);
    if(tp>ptp)positive+=flow;else if(tp<ptp)negative+=flow;
  }
  if(negative===0)return positive>0?100:50;
  const ratio=positive/negative;return 100-100/(1+ratio);
}
function vortex(candles:Candle[],p:number):{plus:number;minus:number}|null{
  if(candles.length<=p)return null;let plus=0,minus=0,tr=0;
  for(let i=candles.length-p;i<candles.length;i++){const c=candles[i],prev=candles[i-1];plus+=Math.abs(c.high-prev.low);minus+=Math.abs(c.low-prev.high);tr+=Math.max(c.high-c.low,Math.abs(c.high-prev.close),Math.abs(c.low-prev.close));}
  if(!tr)return {plus:0,minus:0};return {plus:plus/tr,minus:minus/tr};
}
function stochasticState(values:number[],p:number):{k:number;d:number;previousK:number;previousD:number}|null{
  if(values.length<p+4)return null;const raw:number[]=[];
  for(let end=p;end<=values.length;end++){const sample=values.slice(end-p,end),hi=Math.max(...sample),lo=Math.min(...sample);raw.push(hi===lo?50:100*(sample[sample.length-1]-lo)/(hi-lo));}
  const smooth:number[]=[];for(let i=2;i<raw.length;i++)smooth.push((raw[i]+raw[i-1]+raw[i-2])/3);
  const dSeries:number[]=[];for(let i=2;i<smooth.length;i++)dSeries.push((smooth[i]+smooth[i-1]+smooth[i-2])/3);
  if(smooth.length<2||dSeries.length<2)return null;
  return {k:smooth[smooth.length-1],d:dSeries[dSeries.length-1],previousK:smooth[smooth.length-2],previousD:dSeries[dSeries.length-2]};
}
function obvSeries(candles:Candle[]):number[]{
  let total=0;const out:number[]=[];for(let i=0;i<candles.length;i++){if(i&&candles[i].close>candles[i-1].close)total+=candles[i].volume||candles[i].tickCount;else if(i&&candles[i].close<candles[i-1].close)total-=candles[i].volume||candles[i].tickCount;out.push(total);}return out;
}
function adxApprox(candles:Candle[],p:number):{adx:number;plus:number;minus:number}|null{
  if(candles.length<=p+1)return null;let tr=0,plus=0,minus=0;
  for(let i=candles.length-p;i<candles.length;i++){const c=candles[i],prev=candles[i-1];const up=c.high-prev.high,down=prev.low-c.low;
    plus+=up>down&&up>0?up:0;minus+=down>up&&down>0?down:0;tr+=Math.max(c.high-c.low,Math.abs(c.high-prev.close),Math.abs(c.low-prev.close));}
  if(!tr)return {adx:0,plus:0,minus:0};const pdi=100*plus/tr,mdi=100*minus/tr;return {adx:100*Math.abs(pdi-mdi)/Math.max(1e-9,pdi+mdi),plus:pdi,minus:mdi};
}
function candlePatternDirection(candles:Candle[]):Direction{
  if(candles.length<3)return "WAIT";const a=candles[candles.length-2],b=candles[candles.length-1],prev=candles[candles.length-3];
  const body=Math.abs(b.close-b.open),range=Math.max(1e-12,b.high-b.low),upper=b.high-Math.max(b.open,b.close),lower=Math.min(b.open,b.close)-b.low;
  if(a.close<a.open&&b.close>b.open&&b.open<=a.close&&b.close>=a.open)return "CALL";
  if(a.close>a.open&&b.close<b.open&&b.open>=a.close&&b.close<=a.open)return "PUT";
  if(body/range<=0.1)return "WAIT";
  if(lower>body*2&&upper<body)return "CALL";if(upper>body*2&&lower<body)return "PUT";
  if(body/range>=0.85)return b.close>b.open?"CALL":b.close<b.open?"PUT":"WAIT";
  if(prev.close<prev.open&&a.close< a.open&&b.close>b.open&&b.close>(prev.open+prev.close)/2)return "CALL";
  if(prev.close>prev.open&&a.close>a.open&&b.close<b.open&&b.close<(prev.open+prev.close)/2)return "PUT";
  return "WAIT";
}
function candleSequence(rule:Rule,candles:Candle[]):Direction{
  let params:any={};try{params=JSON.parse(rule.params||"{}");}catch{return "WAIT";}
  const specs=Array.isArray(params.candles)?params.candles:[];if(!specs.length||candles.length<specs.length)return "WAIT";
  const sample=candles.slice(-specs.length);
  for(let i=0;i<specs.length;i++){const c=sample[i],spec=specs[i],body=Math.abs(c.close-c.open),range=Math.max(1e-12,c.high-c.low),dir=c.close>c.open?"green":c.close<c.open?"red":"doji";
    if(spec.direction&&spec.direction!=="any"&&spec.direction!==dir)return "WAIT";
    if(spec.body==="large"&&body/range<0.6)return "WAIT";
    if(spec.body==="small"&&body/range>0.3)return "WAIT";
    if(spec.body==="medium"&&(body/range<0.25||body/range>0.65))return "WAIT";
    if(i>0&&spec.relation==="engulf_prev_3"){const prev=sample[i-1];if(Math.min(c.open,c.close)>Math.min(prev.open,prev.close)||Math.max(c.open,c.close)<Math.max(prev.open,prev.close))return "WAIT";}
    if(i>0&&String(spec.relation||"").startsWith("ratio_")){const prevBody=Math.abs(sample[i-1].close-sample[i-1].open);if(prevBody>0&&body/prevBody<1.5)return "WAIT";}
  }
  return params.entry==="call"?"CALL":params.entry==="put"?"PUT":sample[sample.length-1].close>sample[sample.length-1].open?"CALL":"PUT";
}
function smma(values:number[],p:number):number|null{
  if(values.length<p)return null;let value=mean(values.slice(0,p))!;for(let i=p;i<values.length;i++)value=(value*(p-1)+values[i])/p;return value;
}
function rangeMid(candles:Candle[],p:number):number|null{
  if(candles.length<p)return null;const t=candles.slice(-p);return (Math.max(...t.map(c=>c.high))+Math.min(...t.map(c=>c.low)))/2;
}
function supertrendDirection(candles:Candle[],p:number,mult:number):Direction{
  if(candles.length<p+2)return "WAIT";let upper=0,lower=0,trend:Direction="PUT";
  for(let i=p;i<candles.length;i++){
    const sample=candles.slice(0,i+1),vol=atr(sample,p);if(vol==null)continue;
    const mid=(candles[i].high+candles[i].low)/2,basicUpper=mid+mult*vol,basicLower=mid-mult*vol;
    if(i===p){upper=basicUpper;lower=basicLower;trend=candles[i].close>=mid?"CALL":"PUT";continue;}
    const previousClose=candles[i-1].close,oldUpper=upper,oldLower=lower;
    upper=basicUpper<oldUpper||previousClose>oldUpper?basicUpper:oldUpper;
    lower=basicLower>oldLower||previousClose<oldLower?basicLower:oldLower;
    if(trend==="PUT"&&candles[i].close>oldUpper)trend="CALL";
    else if(trend==="CALL"&&candles[i].close<oldLower)trend="PUT";
  }
  return trend;
}
function parabolicSarDirection(candles:Candle[],step:number,max:number):Direction{
  if(candles.length<5)return "WAIT";let up=candles[1].close>=candles[0].close,af=step;
  let sar=up?Math.min(candles[0].low,candles[1].low):Math.max(candles[0].high,candles[1].high);
  let extreme=up?Math.max(candles[0].high,candles[1].high):Math.min(candles[0].low,candles[1].low);
  for(let i=2;i<candles.length;i++){
    const c=candles[i],prev=candles[i-1],prev2=candles[i-2];sar=sar+af*(extreme-sar);
    if(up){sar=Math.min(sar,prev.low,prev2.low);if(c.low<sar){up=false;sar=extreme;extreme=c.low;af=step;}else if(c.high>extreme){extreme=c.high;af=Math.min(max,af+step);}}
    else{sar=Math.max(sar,prev.high,prev2.high);if(c.high>sar){up=true;sar=extreme;extreme=c.high;af=step;}else if(c.low<extreme){extreme=c.low;af=Math.min(max,af+step);}}
  }
  return up?"CALL":"PUT";
}
function ichimokuCloud(candles:Candle[],tenkanP:number,kijunP:number,senkouP:number){
  const tenkan=rangeMid(candles,tenkanP),kijun=rangeMid(candles,kijunP),senkouB=rangeMid(candles,senkouP);
  if(tenkan==null||kijun==null||senkouB==null)return null;
  const a=(tenkan+kijun)/2;return {tenkan,kijun,cloudHigh:Math.max(a,senkouB),cloudLow:Math.min(a,senkouB)};
}
function regression(values:number[]):{slope:number;last:number}|null{
  if(values.length<5)return null;const n=values.length,xMean=(n-1)/2,yMean=mean(values)!;
  let numerator=0,denominator=0;for(let i=0;i<n;i++){numerator+=(i-xMean)*(values[i]-yMean);denominator+=(i-xMean)**2;}
  const slope=denominator?numerator/denominator:0;return {slope,last:yMean+slope*(n-1)};
}
function evaluateRule(rule:Rule,candles:Candle[],context:{payout?:number|null;regime?:string;patternSettings?:Record<string,unknown>}={}):RuleResult{
  const values=sourceValues(candles,rule.source),last=values[values.length-1],prev=values[values.length-2],p=periodOf(rule),op=String(rule.operator||"signal"),ind=String(rule.indicator||"");
  const result=(direction:Direction,pass=direction!=="WAIT",reason=ind.toUpperCase()):RuleResult=>({direction,pass,reason});
  const filter=(pass:boolean,reason=ind.toUpperCase()):RuleResult=>({direction:"WAIT",pass,reason,filterOnly:true});
  const avg=(kind:string)=>movingAverage(values,kind,p);
  if(ind==="payout"){const params=rule.params?parseRuleParams(rule.params):null;const minimum=Number(params?.min)||numericValue(rule.value,75);const payout=Number(context.payout);return filter(Number.isFinite(payout)&&payout>=minimum,"PAYOUT_FILTER");}
  if(ind==="vwap"){
    const lastTime=candles[candles.length-1].timestamp,day=new Date(lastTime).toISOString().slice(0,10),session=candles.filter(c=>new Date(c.timestamp).toISOString().slice(0,10)===day);
    const weighted=session.reduce((a,c)=>{const v=Math.max(0,c.volume||c.tickCount);return {pv:a.pv+((c.high+c.low+c.close)/3)*v,v:a.v+v};},{pv:0,v:0});
    const vwap=weighted.v?weighted.pv/weighted.v:mean(session.map(c=>(c.high+c.low+c.close)/3));
    if(vwap==null)return result("WAIT",false,"VWAP_HISTORY");
    const previous=candles.slice(0,-1),prevSession=previous.filter(c=>new Date(c.timestamp).toISOString().slice(0,10)===day);
    const prevW=prevSession.reduce((a,c)=>{const v=Math.max(0,c.volume||c.tickCount);return {pv:a.pv+((c.high+c.low+c.close)/3)*v,v:a.v+v};},{pv:0,v:0});
    const prevVwap=prevW.v?prevW.pv/prevW.v:mean(prevSession.map(c=>(c.high+c.low+c.close)/3))??vwap;
    if(op==="above")return filter(last>vwap);if(op==="below")return filter(last<vwap);
    const d=op==="crossUp"||op==="crossDown"?crossover(last,vwap,prev,prevVwap):compareDirection(last,vwap);
    return result(op==="crossDown"&&d==="CALL"?"WAIT":op==="crossUp"&&d==="PUT"?"WAIT":d);
  }
  if(ind==="alligator"){
    const mid=candles.map(c=>(c.high+c.low)/2),params=rule.params?parseRuleParams(rule.params):null;
    const shifted=(period:number,shift:number)=>smma(mid.slice(0,Math.max(0,mid.length-shift)),period);
    const jaw=shifted(Number(params?.jaw)||13,Number(params?.jawShift)||8),teeth=shifted(Number(params?.teeth)||8,Number(params?.teethShift)||5),lips=shifted(Number(params?.lips)||5,Number(params?.lipsShift)||3);
    const pj=smma(mid.slice(0,-(Number(params?.jawShift)||8)-1),Number(params?.jaw)||13),pt=smma(mid.slice(0,-(Number(params?.teethShift)||5)-1),Number(params?.teeth)||8),pl=smma(mid.slice(0,-(Number(params?.lipsShift)||3)-1),Number(params?.lips)||5);
    if(jaw==null||teeth==null||lips==null)return result("WAIT",false,"ALLIGATOR_HISTORY");
    if(op==="rising"||op==="falling")return filter(op==="rising"?lips>(pl??lips):lips<(pl??lips));
    if(op==="crossUp"||op==="crossDown"){const d=crossover(lips,teeth,pl??lips,pt??teeth);return result(op==="crossDown"&&d==="CALL"?"WAIT":op==="crossUp"&&d==="PUT"?"WAIT":d);}
    return result(lips>teeth&&teeth>jaw?"CALL":lips<teeth&&teeth<jaw?"PUT":"WAIT");
  }
  if(ind==="supertrend"){
    const params=rule.params?parseRuleParams(rule.params):null,trend=supertrendDirection(candles,Number(params?.atr)||10,Number(params?.multiplier)||3);
    if(trend==="WAIT")return result("WAIT",false,"SUPERTREND_HISTORY");
    if(op==="above")return filter(last>ema(values,p)!);if(op==="below")return filter(last<ema(values,p)!);
    if(op==="crossUp"||op==="crossDown"){const before=supertrendDirection(candles.slice(0,-1),Number(params?.atr)||10,Number(params?.multiplier)||3);return result(op==="crossUp"&&trend==="CALL"&&before==="PUT"?"CALL":op==="crossDown"&&trend==="PUT"&&before==="CALL"?"PUT":"WAIT");}
    return result(trend);
  }
  if(ind==="parabolicSar"){
    const params=rule.params?parseRuleParams(rule.params):null,trend=parabolicSarDirection(candles,Number(params?.step)||0.02,Number(params?.max)||0.2);
    if(trend==="WAIT")return result("WAIT",false,"SAR_HISTORY");
    if(op==="above")return filter(trend==="CALL");if(op==="below")return filter(trend==="PUT");
    if(op==="crossUp"||op==="crossDown"){const before=parabolicSarDirection(candles.slice(0,-1),Number(params?.step)||0.02,Number(params?.max)||0.2);return result(op==="crossUp"&&trend==="CALL"&&before==="PUT"?"CALL":op==="crossDown"&&trend==="PUT"&&before==="CALL"?"PUT":"WAIT");}
    return result(trend);
  }
  if(ind==="ichimoku"){
    const params=rule.params?parseRuleParams(rule.params):null,cloud=ichimokuCloud(candles,Number(params?.tenkan)||9,Number(params?.kijun)||26,Number(params?.senkou)||52);
    if(!cloud)return result("WAIT",false,"ICHIMOKU_HISTORY");
    if(op==="above")return filter(last>cloud.cloudHigh);if(op==="below")return filter(last<cloud.cloudLow);
    if(op==="crossUp"||op==="crossDown"){const prior=ichimokuCloud(candles.slice(0,-1),Number(params?.tenkan)||9,Number(params?.kijun)||26,Number(params?.senkou)||52);if(!prior)return result("WAIT",false,"ICHIMOKU_HISTORY");const d=crossover(cloud.tenkan,cloud.kijun,prior.tenkan,prior.kijun);return result(op==="crossUp"&&d==="CALL"?"CALL":op==="crossDown"&&d==="PUT"?"PUT":"WAIT");}
    return result(last>cloud.cloudHigh?"CALL":last<cloud.cloudLow?"PUT":"WAIT");
  }
  if(ind==="pivot"){
    if(candles.length<2)return result("WAIT",false,"PIVOT_HISTORY");
    const previous=candles[candles.length-2],pivot=(previous.high+previous.low+previous.close)/3;
    if(op==="above")return filter(last>pivot);if(op==="below")return filter(last<pivot);
    return result(last>pivot&&prev<=pivot?"CALL":last<pivot&&prev>=pivot?"PUT":"WAIT");
  }
  if(ind==="fractals"){
    let high:number|null=null,low:number|null=null;const left=2,right=2,start=Math.max(left,candles.length-100-right);
    for(let i=candles.length-right-1;i>=start&&(high==null||low==null);i--){
      const c=candles[i],window=candles.slice(i-left,i+right+1);
      if(high==null&&window.every((x,j)=>j===left||c.high>x.high))high=c.high;
      if(low==null&&window.every((x,j)=>j===left||c.low<x.low))low=c.low;
    }
    return result(high!=null&&last>high?"CALL":low!=null&&last<low?"PUT":"WAIT");
  }
  if(ind==="zigzag"){
    const depth=12,deviation=0.05,window=candles.slice(-depth),origin=window[0]?.close??last,change=origin?(last-origin)/origin:0;
    return result(change>=deviation?"CALL":change<=-deviation?"PUT":"WAIT");
  }
  if(ind==="trendline"){
    const lookback=Math.min(100,Math.max(10,p)),window=candles.slice(-lookback),upper=regression(window.map(c=>c.high)),lower=regression(window.map(c=>c.low));
    if(!upper||!lower)return result("WAIT",false,"TRENDLINE_HISTORY");
    const tolerance=Math.max((atr(candles,14)||Math.abs(last-prev))*0.15,last*0.0005),nearSupport=last-lower.last<=tolerance&&last>=lower.last-tolerance,nearResistance=upper.last-last<=tolerance&&last<=upper.last+tolerance;
    if(op==="above")return filter(last>(upper.last+lower.last)/2);if(op==="below")return filter(last<(upper.last+lower.last)/2);
    return result(nearSupport&&!nearResistance?"CALL":nearResistance&&!nearSupport?"PUT":"WAIT");
  }
  if(ind==="falseBreakout"||ind==="liquidity"||ind==="retest"){
    const lookback=ind==="liquidity"?50:100,reference=candles.slice(-(lookback+2),-2),recent=candles.slice(-7,-2),hi=Math.max(...reference.map(c=>c.high)),lo=Math.min(...reference.map(c=>c.low)),c=candles[candles.length-1],prior=candles[candles.length-2],tol=Math.max(last*0.001,(atr(candles,14)||0)*0.1);
    if(!reference.length)return result("WAIT",false,"STRUCTURE_HISTORY");
    if(ind==="falseBreakout")return result(prior.high>hi&&prior.close<=hi&&c.close<hi?"PUT":prior.low<lo&&prior.close>=lo&&c.close>lo?"CALL":"WAIT");
    if(ind==="liquidity")return result(c.low<lo&&c.close>lo?"CALL":c.high>hi&&c.close<hi?"PUT":"WAIT");
    const brokeUp=recent.some(x=>x.close>hi),brokeDown=recent.some(x=>x.close<lo);
    return result(brokeUp&&c.low<=hi+tol&&c.close>hi?"CALL":brokeDown&&c.high>=lo-tol&&c.close<lo?"PUT":"WAIT");
  }
  if(ind==="orderBlock"){
    const lookback=Math.min(80,candles.length-3),c=candles[candles.length-1];let found:Direction="WAIT",zoneLow=0,zoneHigh=0;
    for(let i=candles.length-2;i>=Math.max(1,candles.length-lookback);i--){const block=candles[i],impulse=candles[i+1];const bull=block.close<block.open&&impulse.close>block.high,bear=block.close>block.open&&impulse.close<block.low;if(bull||bear){found=bull?"CALL":"PUT";zoneLow=block.low;zoneHigh=block.high;break;}}
    return result(found!=="WAIT"&&c.low<=zoneHigh&&c.high>=zoneLow&&((found==="CALL"&&c.close>c.open)||(found==="PUT"&&c.close<c.open))?found:"WAIT");
  }
  if(ind==="marketRegime"){
    const adx=adxApprox(candles,14);if(!adx)return result("WAIT",false,"REGIME_HISTORY");
    const params=rule.params?parseRuleParams(rule.params):null,trendMin=Number(params?.trendMin)||60,rangeMax=Number(params?.rangeMax)||40;
    const trendScore=Math.min(100,adx.adx*2.5),rangeScore=Math.max(0,100-trendScore);
    const regime=String(context.regime||"any");
    if(regime==="any")return filter(true,"MARKET_REGIME");
    return filter(regime==="range"?rangeScore>=rangeMax:regime==="trend"||regime==="impulse"?trendScore>=trendMin:true,"MARKET_REGIME");
  }
  if(ind==="price"){const d=compareDirection(last,prev);return result(op==="below"||op==="falling"||op==="crossDown"?(d==="CALL"?"PUT":d==="PUT"?"CALL":"WAIT"):d);}
  if(["sma","ema","wma","hma","dema","tema"].includes(ind)){
    const now=avg(ind),before=movingAverage(values.slice(0,-1),ind,p);
    if(now==null||before==null)return result("WAIT",false,"MA_HISTORY");
    if(op==="trend")return result(last>now?"CALL":last<now?"PUT":"WAIT",last!==now,"MOVING_AVERAGE_TREND");
    if(op==="above")return result(last>now?"CALL":"WAIT",last>now,"MOVING_AVERAGE_ABOVE");
    if(op==="below")return result(last<now?"PUT":"WAIT",last<now,"MOVING_AVERAGE_BELOW");
    const dir=op==="crossUp"||op==="crossDown"?crossover(last,now,prev,before):op==="rising"?compareDirection(now,before):op==="falling"?compareDirection(before,now):compareDirection(last,now);
    const d=op==="crossDown"&&dir==="CALL"?"WAIT":op==="crossUp"&&dir==="PUT"?"WAIT":dir;
    return result(d,d!=="WAIT","MOVING_AVERAGE");
  }
  if(ind==="rsi"){
    const v=rsi(values,p);if(v==null)return result("WAIT",false,"RSI_HISTORY");const [lo,hi]=thresholds(rule.value,30,70);
    if(op==="above")return filter(v>numericValue(rule.value,50));if(op==="below")return filter(v<numericValue(rule.value,50));
    if(op==="turnsUp"||op==="turnsDown"){const s=rsiSeries(values,p);const d=s.length>1?compareDirection(s[s.length-1],s[s.length-2]):"WAIT";return result(op==="turnsDown"?(d==="PUT"?"PUT":"WAIT"):(d==="CALL"?"CALL":"WAIT"));}
    return result(v<=lo?"CALL":v>=hi?"PUT":"WAIT",v<=lo||v>=hi,"RSI");
  }
  if(ind==="macd"){
    const fast=ema(values,12),slow=ema(values,26),pf=ema(values.slice(0,-1),12),ps=ema(values.slice(0,-1),26);
    if(fast==null||slow==null||pf==null||ps==null)return result("WAIT",false,"MACD_HISTORY");
    const m=fast-slow,pm=pf-ps,d=op==="crossUp"||op==="crossDown"?crossover(m,0,pm,0):compareDirection(m,0);
    if(op==="rising")return filter(m>pm);if(op==="falling")return filter(m<pm);if(op==="above")return filter(m>numericValue(rule.value,0));if(op==="below")return filter(m<numericValue(rule.value,0));
    return result(op==="crossDown"&&d==="CALL"?"WAIT":op==="crossUp"&&d==="PUT"?"WAIT":d);
  }
  if(ind==="stochastic"||ind==="stochRsi"){
    const state=ind==="stochastic"?stochasticCandleState(candles,p):stochasticState(rsiSeries(values,p),3);
    if(!state)return result("WAIT",false,"OSCILLATOR_HISTORY");const [lo,hi]=thresholds(rule.value,20,80);
    if(op==="above")return filter(state.k>numericValue(rule.value,50));if(op==="below")return filter(state.k<numericValue(rule.value,50));
    if(op==="levelCross"){const params=rule.params?parseRuleParams(rule.params):null,buyMaxK=Math.max(lo,Math.min(100,Number(params?.buyMaxK)||30)),sellMinK=Math.min(hi,Math.max(0,Number(params?.sellMinK)||70)),buy=state.previousK<=lo&&state.k>lo&&state.k<=buyMaxK,sell=state.previousK>=hi&&state.k<hi&&state.k>=sellMinK,direction:Direction=buy?"CALL":sell?"PUT":"WAIT";return result(direction,buy||sell,`STOCHASTIC_LEVEL_CROSS_BOUNDED prevK=${state.previousK.toFixed(2)} currentK=${state.k.toFixed(2)} buyMaxK=${buyMaxK} sellMinK=${sellMinK}`);}
    if(op==="levelCrossUp")return result(state.previousK<=lo&&state.k>lo?"CALL":"WAIT",state.previousK<=lo&&state.k>lo,"STOCHASTIC_CROSSED_ABOVE_OVERSOLD");
    if(op==="levelCrossDown")return result(state.previousK>=hi&&state.k<hi?"PUT":"WAIT",state.previousK>=hi&&state.k<hi,"STOCHASTIC_CROSSED_BELOW_OVERBOUGHT");
    if(op==="crossUp"||op==="crossDown"){const d=crossover(state.k,state.d,state.previousK,state.previousD);return result(op==="crossDown"&&d==="CALL"?"WAIT":op==="crossUp"&&d==="PUT"?"WAIT":d);}
    if(op==="turnsUp"||op==="turnsDown"){const d=compareDirection(state.k,state.previousK);return result(op==="turnsDown"?(d==="PUT"?"PUT":"WAIT"):(d==="CALL"?"CALL":"WAIT"));}
    return result(state.k<=lo?"CALL":state.k>=hi?"PUT":"WAIT");
  }
  if(ind==="mfi"){
    const v=mfi(candles,p),pv=mfi(candles.slice(0,-1),p);if(v==null)return result("WAIT",false,"MFI_HISTORY");const [lo,hi]=thresholds(rule.value,20,80);
    if(op==="above")return filter(v>numericValue(rule.value,50));if(op==="below")return filter(v<numericValue(rule.value,50));
    if(op==="turnsUp")return result(pv!=null&&v>pv?"CALL":"WAIT");if(op==="turnsDown")return result(pv!=null&&v<pv?"PUT":"WAIT");
    return result(v<=lo?"CALL":v>=hi?"PUT":"WAIT");
  }
  if(ind==="vortex"){
    const v=vortex(candles,p),pv=vortex(candles.slice(0,-1),p);if(!v||!pv)return result("WAIT",false,"VORTEX_HISTORY");
    if(op==="rising")return filter(v.plus>pv.plus);if(op==="falling")return filter(v.plus<pv.plus);
    const d=op==="crossUp"||op==="crossDown"?crossover(v.plus,v.minus,pv.plus,pv.minus):compareDirection(v.plus,v.minus);
    return result(op==="crossDown"&&d==="CALL"?"WAIT":op==="crossUp"&&d==="PUT"?"WAIT":d);
  }
  if(ind==="awesome"||ind==="momentum"||ind==="roc"){
    let v=0,pv=0;if(ind==="awesome"){const med=candles.map(c=>(c.high+c.low)/2);v=(sma(med,5)??0)-(sma(med,34)??0);pv=(sma(med.slice(0,-1),5)??0)-(sma(med.slice(0,-1),34)??0);}
    else {const ago=values.length-1-p;if(ago<0)return result("WAIT",false,"MOMENTUM_HISTORY");v=ind==="roc"?(values[values.length-1]-values[ago])/Math.max(1e-12,values[ago])*100:values[values.length-1]-values[ago];pv=ind==="roc"?(values[values.length-2]-values[Math.max(0,ago-1)])/Math.max(1e-12,values[Math.max(0,ago-1)])*100:values[values.length-2]-values[Math.max(0,ago-1)];}
    if(op==="rising")return filter(v>pv);if(op==="falling")return filter(v<pv);if(op==="above")return filter(v>numericValue(rule.value,0));if(op==="below")return filter(v<numericValue(rule.value,0));return result(compareDirection(v,0));
  }
  if(ind==="cci"){const v=cci(candles,p),pv=cci(candles.slice(0,-1),p);if(v==null)return result("WAIT",false,"CCI_HISTORY");const [lo,hi]=thresholds(rule.value,-100,100);if(op==="above")return filter(v>numericValue(rule.value,0));if(op==="below")return filter(v<numericValue(rule.value,0));if(op==="turnsUp")return result(pv!=null&&v>pv?"CALL":"WAIT");if(op==="turnsDown")return result(pv!=null&&v<pv?"PUT":"WAIT");return result(v<=lo?"CALL":v>=hi?"PUT":"WAIT");}
  if(ind==="williams"){const v=williams(candles,p),pv=williams(candles.slice(0,-1),p);if(v==null)return result("WAIT",false,"WILLIAMS_HISTORY");const [lo,hi]=thresholds(rule.value,-80,-20);if(op==="above")return filter(v>numericValue(rule.value,-50));if(op==="below")return filter(v<numericValue(rule.value,-50));if(op==="turnsUp")return result(pv!=null&&v>pv?"CALL":"WAIT");if(op==="turnsDown")return result(pv!=null&&v<pv?"PUT":"WAIT");return result(v<=lo?"CALL":v>=hi?"PUT":"WAIT");}
  if(ind==="mtfTrend"){
    const fast=ema(values,9),slow=ema(values,21),priorFast=ema(values.slice(0,-1),9),priorSlow=ema(values.slice(0,-1),21);
    if(fast==null||slow==null||priorFast==null||priorSlow==null)return result("WAIT",false,"MTF_TREND_HISTORY");
    const strength=Math.abs(fast-slow)/(atr(candles,14)||Math.max(1e-12,Math.abs(last-prev)))*100;
    const minimumStrength=numericValue(parseRuleParams(rule.params||"")?.strength,60);
    if(op==="rising")return filter(Math.abs(fast-slow)>Math.abs(priorFast-priorSlow));
    if(op==="falling")return filter(Math.abs(fast-slow)<Math.abs(priorFast-priorSlow));
    return result(strength>=minimumStrength?(fast>slow?"CALL":fast<slow?"PUT":"WAIT"):"WAIT");
  }
  if(ind==="adx"){const v=adxApprox(candles,p);if(!v)return result("WAIT",false,"ADX_HISTORY");if(op==="rising")return filter(v.adx>(adxApprox(candles.slice(0,-1),p)?.adx??0));if(op==="falling")return filter(v.adx<(adxApprox(candles.slice(0,-1),p)?.adx??0));if(op==="above")return filter(v.adx>numericValue(rule.value,22));return result(v.adx>=numericValue(rule.value,22)?compareDirection(v.plus,v.minus):"WAIT");}
  if(ind==="bollinger"||ind==="keltner"||ind==="donchian"){
    let upper:number,lower:number,middle:number;
    if(ind==="bollinger"){const b=bollinger(values,p,2);if(!b)return result("WAIT",false,"BOLLINGER_HISTORY");upper=b.upper;lower=b.lower;middle=b.middle;}
    else if(ind==="keltner"){const params=rule.params?parseRuleParams(rule.params):null;const mid=ema(values,p),vol=atr(candles,Number(params?.atr)||10);if(mid==null||vol==null)return result("WAIT",false,"KELTNER_HISTORY");const mult=Number(params?.multiplier)||2;middle=mid;upper=mid+vol*mult;lower=mid-vol*mult;}
    else {const t=candles.slice(-p);if(t.length<p)return result("WAIT",false,"DONCHIAN_HISTORY");upper=Math.max(...t.map(c=>c.high));lower=Math.min(...t.map(c=>c.low));middle=(upper+lower)/2;}
    if(op==="above")return filter(last>middle);if(op==="below")return filter(last<middle);return result(last>upper?"CALL":last<lower?"PUT":"WAIT");
  }
  if(ind==="atr"){const v=atr(candles,p),pv=atr(candles.slice(0,-1),p);if(v==null||pv==null)return result("WAIT",false,"ATR_HISTORY");const history:number[]=[];for(let i=Math.max(p+2,candles.length-12);i<candles.length;i++){const value=atr(candles.slice(0,i),p);if(value!=null)history.push(value);}const baseline=mean(history)??pv;if(op==="rising")return filter(v>baseline);if(op==="falling")return filter(v<baseline);return filter(op==="above"?v>numericValue(rule.value,0):op==="below"?v<numericValue(rule.value,0):v>baseline,"ATR_FILTER");}
  if(ind==="stddev"){const v=stddev(values,p),pv=stddev(values.slice(0,-1),p);if(v==null||pv==null)return result("WAIT",false,"STDDEV_HISTORY");return filter(op==="rising"?v>pv:op==="falling"?v<pv:op==="above"?v>numericValue(rule.value,0):v<numericValue(rule.value,0),"STDDEV_FILTER");}
  if(ind==="obv"){const series=obvSeries(candles),signal=ema(series,Math.min(p,series.length));if(series.length<2||signal==null)return result("WAIT",false,"OBV_HISTORY");const previousSignal=ema(series.slice(0,-1),Math.min(p,series.length-1))??signal;const d=op==="crossUp"||op==="crossDown"?crossover(series[series.length-1],signal,series[series.length-2],previousSignal):compareDirection(series[series.length-1],signal);return op==="rising"||op==="falling"?filter(op==="rising"?series[series.length-1]>series[series.length-2]:series[series.length-1]<series[series.length-2]):result(op==="crossDown"&&d==="CALL"?"WAIT":op==="crossUp"&&d==="PUT"?"WAIT":d);}
  if(ind==="volume"||ind==="tickRate"||ind==="tickAcceleration"){const series=candles.map(c=>ind==="volume"?c.volume:c.tickCount);const current=series[series.length-1],base=mean(series.slice(Math.max(0,series.length-p-1),-1))??0;const prior=series[series.length-2]??0;const params=rule.params?parseRuleParams(rule.params):null;const fallback=ind==="volume"?1.5:ind==="tickRate"?1.3:1.8;const multiplier=Number(params?.multiplier)||numericValue(rule.value,fallback);const pass=op==="rising"?current>prior:current>Math.max(0,base)*multiplier;return filter(pass,ind.toUpperCase());}
  if(ind==="candlePattern"){
    const params=rule.params?parseRuleParams(rule.params):{};
    const candidates=[...(params?.pinbar==="true"?["pinbar"]:[]),...(params?.engulfing==="true"?["engulfing"]:[]),...(params?.doji==="true"||params?.dojiFilter==="true"?["doji"]:[]),...(params?.hammer==="true"?["hammer"]:[]),...(params?.marubozu==="true"?["marubozu"]:[]),...(params?.stars==="true"?["morningEvening","threeSoldiersCrows"]:[])];
    const matches=candidates.map(name=>({name,...patternMatch(name,candles)})).filter(item=>item.matched);
    const directional=matches.map(item=>item.direction).filter(d=>d!=="WAIT");
    const direction=directional.includes("CALL")&&!directional.includes("PUT")?"CALL":directional.includes("PUT")&&!directional.includes("CALL")?"PUT":"WAIT";
    return {direction,pass:matches.length>0,reason:"CANDLE_PATTERN"};
  }
  if(ind==="chartPattern"){
    const params=rule.params?parseRuleParams(rule.params):null,lookback=Math.min(100,Number(params?.lookback)||100),window=candles.slice(-lookback);
    const patterns=["doubleTopBottom","tripleTop","tripleBottom","headShoulders","inverseHeadShoulders","triangleWedge","ascendingTriangle","descendingTriangle","risingWedge","fallingWedge","flagPennant","pennant","channelPattern","bullChannel","bearChannel","rectangle","cupHandle","invertedCupHandle","roundingBottom","roundingTop","diamondPattern","trendChange","breakoutRetest","falseBreakout","liquiditySweep","orderBlock"];
    const found=patterns.map(name=>({name,...patternMatch(name,window,{...context.patternSettings,tolerance:Number(params?.tolerance)||context.patternSettings?.tolerance})})).filter(x=>x.matched&&x.direction!=="WAIT");
    if(!found.length)return result("WAIT");
    const calls=found.filter(x=>x.direction==="CALL").length,puts=found.filter(x=>x.direction==="PUT").length;
    return result(calls>puts?"CALL":puts>calls?"PUT":"WAIT");
  }
  if(["doubleTopBottom","headShoulders","triangleWedge","flagPennant","channelPattern","cupHandle","diamondPattern"].includes(ind)){
    const params=rule.params?parseRuleParams(rule.params):null,lookback=Math.min(100,Number(params?.lookback)||p||100),match=patternMatch(ind,candles.slice(-lookback),context.patternSettings||{});
    return result(match.matched?match.direction:"WAIT",match.matched,"CHART_PATTERN_"+ind.toUpperCase());
  }
  if(ind==="candleSequence"){const d=candleSequence(rule,candles);return result(d);}
  if(ind==="heikenAshi"){const t=candles.slice(-periodOf(rule));if(t.length<3)return result("WAIT",false,"HA_HISTORY");let ho=(t[0].open+t[0].close)/2,hc=(t[0].open+t[0].high+t[0].low+t[0].close)/4;for(const c of t.slice(1)){const nc=(c.open+c.high+c.low+c.close)/4;ho=(ho+hc)/2;hc=nc;}return result(hc>ho?"CALL":hc<ho?"PUT":"WAIT");}
  if(ind==="priceAction"){const t=candles.slice(-3);if(t.length<3)return result("WAIT",false,"PRICE_ACTION_HISTORY");const up=t[2].high>t[1].high&&t[2].low>t[1].low,down=t[2].high<t[1].high&&t[2].low<t[1].low;return result(up?"CALL":down?"PUT":"WAIT");}
  if(ind==="support"||ind==="breakout"){const params=rule.params?parseRuleParams(rule.params):null;const lookback=ind==="support"?Math.max(p,Number(params?.lookback)||p):p;const t=candles.slice(-lookback);if(t.length<5)return result("WAIT",false,"LEVEL_HISTORY");const prevs=t.slice(0,-1),hi=Math.max(...prevs.map(c=>c.high)),lo=Math.min(...prevs.map(c=>c.low)),vol=atr(candles,Math.min(14,p))??Math.abs(last-prev);if(ind==="breakout")return result(last>hi?"CALL":last<lo?"PUT":"WAIT");const tolerance=last*0.001,zone=Math.max(tolerance,vol*.05);const ns=last-lo<=zone&&last>=lo,nr=hi-last<=zone&&last<=hi;return result(ns&&!nr?"CALL":nr&&!ns?"PUT":"WAIT");}
  return result("WAIT",false,"UNSUPPORTED_RULE");
}

function globalFilters(config:Config,candles:Candle[]):{pass:boolean;reason:string|null}{
  const p=14,adx=adxApprox(candles,p),v=atr(candles,p),vPrev=atr(candles.slice(0,-1),p);
  const regime=String(config.regime||"any"),vol=String(config.volatility||"any");
  const baseline=mean(candles.slice(-30).map(c=>c.high-c.low))??0;
  if(regime!=="any"){
    if(!adx||v==null)return {pass:false,reason:"REGIME_HISTORY"};
    const actual=adx.adx>25?"trend":adx.adx<15?"range":"impulse";
    const lowVol=baseline>0&&v<baseline*.8,highVol=baseline>0&&v>baseline*1.35;
    if((regime==="trend"&&actual!=="trend")||(regime==="range"&&actual!=="range")||(regime==="impulse"&&actual!=="impulse")||(regime==="lowvol"&&!lowVol)||(regime==="highvol"&&!highVol))return {pass:false,reason:"REGIME_FILTER"};
  }
  if(vol!=="any"){
    if(v==null||vPrev==null||baseline<=0)return {pass:false,reason:"VOLATILITY_HISTORY"};
    const expanding=v>vPrev*1.03,high=v>baseline*1.35,low=v<baseline*.8;
    if((vol==="expanding"&&!expanding)||(vol==="high"&&!high)||(vol==="low"&&!low)||(vol==="normal"&&(high||low)))return {pass:false,reason:"VOLATILITY_FILTER"};
  }
  const acceleration=String(config.tickAcceleration||"off");
  if(acceleration!=="off"){
    const recentBars=candles.slice(-5),previousBars=candles.slice(-10,-5);
    if(recentBars.length<5||previousBars.length<5)return {pass:false,reason:"TICK_ACCELERATION_HISTORY"};
    const recent=recentBars.reduce((n,c)=>n+Math.max(0,Number(c.tickCount)||0),0)/recentBars.length;
    const previous=previousBars.reduce((n,c)=>n+Math.max(0,Number(c.tickCount)||0),0)/previousBars.length;
    const threshold=acceleration==="required"?1.5:1.2;
    if(previous<=0||recent<previous*threshold)return {pass:false,reason:"TICK_ACCELERATION_FILTER"};
  }
  return {pass:true,reason:null};
}
function passesTrendEfficiencyFilter(candles:Candle[]):boolean{
  const sample=candles.slice(-21);
  if(sample.length<21)return false;
  let travelled=0;
  for(let i=1;i<sample.length;i++)travelled+=Math.abs(sample[i].close-sample[i-1].close);
  if(travelled<=0)return false;
  const net=Math.abs(sample[sample.length-1].close-sample[0].close);
  // Kaufman-style efficiency ratio rejects choppy back-and-forth price action.
  return net/travelled>=0.25;
}
function patternMatch(pattern:string,candles:Candle[],settings:Record<string,unknown>={}):{matched:boolean;direction:Direction}{
  if(candles.length<3)return {matched:false,direction:"WAIT"};
  const a=candles[candles.length-2],b=candles[candles.length-1],p=candles[candles.length-3];
  const body=Math.abs(b.close-b.open),range=Math.max(1e-12,b.high-b.low),upper=b.high-Math.max(b.open,b.close),lower=Math.min(b.open,b.close)-b.low;
  const bullish=b.close>b.open,bearish=b.close<b.open;
  if(pattern==="engulfing")return {matched:(a.close<a.open&&bullish&&b.open<=a.close&&b.close>=a.open)||(a.close>a.open&&bearish&&b.open>=a.close&&b.close<=a.open),direction:bullish?"CALL":bearish?"PUT":"WAIT"};
  if(pattern==="pinbar"||pattern==="hammer")return {matched:(lower>=body*2.2&&upper<=Math.max(body,.00000001))||(upper>=body*2.2&&lower<=Math.max(body,.00000001)),direction:lower>upper?"CALL":"PUT"};
  if(pattern==="doji")return {matched:body/range<=.1,direction:"WAIT"};
  if(pattern==="marubozu")return {matched:body/range>=.85,direction:bullish?"CALL":bearish?"PUT":"WAIT"};
  if(pattern==="morningEvening"){
    const middle=Math.abs(a.close-a.open)/Math.max(1e-12,a.high-a.low)<.35;
    const morning=p.close<p.open&&middle&&bullish&&b.close>(p.open+p.close)/2;
    const evening=p.close>p.open&&middle&&bearish&&b.close<(p.open+p.close)/2;
    return {matched:morning||evening,direction:morning?"CALL":evening?"PUT":"WAIT"};
  }
  if(pattern==="threeSoldiersCrows"){
    const c=candles.slice(-3),up=c.every(x=>x.close>x.open),down=c.every(x=>x.close<x.open);
    return {matched:up||down,direction:up?"CALL":down?"PUT":"WAIT"};
  }
  if(pattern==="tripleTop"||pattern==="tripleBottom"){
    const window=candles.slice(-60),peaks:number[]=[],troughs:number[]=[];
    for(let i=2;i<window.length-2;i++){if(window[i].high>window[i-1].high&&window[i].high>window[i+1].high)peaks.push(window[i].high);if(window[i].low<window[i-1].low&&window[i].low<window[i+1].low)troughs.push(window[i].low);}
    const range=Math.max(...window.map(c=>c.high))-Math.min(...window.map(c=>c.low)),tol=range*(Math.min(80,Math.max(5,Number(settings.tolerance)||25))/1000);
    const points=pattern==="tripleTop"?peaks.slice(-3):troughs.slice(-3);
    const aligned=points.length===3&&Math.max(...points)-Math.min(...points)<=tol;
    return {matched:aligned&&(pattern==="tripleTop"?b.close<Math.min(...points)&&bearish:b.close>Math.max(...points)&&bullish),direction:pattern==="tripleTop"?"PUT":"CALL"};
  }
  if(pattern==="headShoulders"||pattern==="inverseHeadShoulders"){
    const window=candles.slice(-80),peaks:number[]=[],troughs:number[]=[];
    for(let i=2;i<window.length-2;i++){if(window[i].high>window[i-1].high&&window[i].high>window[i+1].high)peaks.push(i);if(window[i].low<window[i-1].low&&window[i].low<window[i+1].low)troughs.push(i);}
    if(pattern==="headShoulders"&&peaks.length>=3){const [l,h,r]=peaks.slice(-3),left=window[l].high,head=window[h].high,right=window[r].high,tol=Math.max(1e-12,head)*(Math.min(80,Math.max(5,Number(settings.tolerance)||30))/1000),neck=Math.min(...window.slice(l,r+1).filter((_,i)=>l+i!==h).map(c=>c.low));return {matched:head>left&&head>right&&Math.abs(left-right)<=tol&&b.close<neck&&bearish,direction:"PUT"};}
    if(pattern==="inverseHeadShoulders"&&troughs.length>=3){const [l,h,r]=troughs.slice(-3),left=window[l].low,head=window[h].low,right=window[r].low,tol=Math.max(1e-12,Math.abs(head))*(Math.min(80,Math.max(5,Number(settings.tolerance)||30))/1000),neck=Math.max(...window.slice(l,r+1).filter((_,i)=>l+i!==h).map(c=>c.high));return {matched:head<left&&head<right&&Math.abs(left-right)<=tol&&b.close>neck&&bullish,direction:"CALL"};}
    return {matched:false,direction:"WAIT"};
  }
  if(pattern==="ascendingTriangle"||pattern==="descendingTriangle"){
    const window=candles.slice(-30),half=Math.floor(window.length/2),first=window.slice(0,half),second=window.slice(half,-1);
    const firstHigh=Math.max(...first.map(c=>c.high)),secondHigh=Math.max(...second.map(c=>c.high)),firstLow=Math.min(...first.map(c=>c.low)),secondLow=Math.min(...second.map(c=>c.low));
    const tol=(Math.max(...window.map(c=>c.high))-Math.min(...window.map(c=>c.low)))*.015;
    const up=pattern==="ascendingTriangle"&&Math.abs(firstHigh-secondHigh)<=tol&&secondLow>firstLow&&b.close>secondHigh;
    const down=pattern==="descendingTriangle"&&Math.abs(firstLow-secondLow)<=tol&&secondHigh<firstHigh&&b.close<secondLow;
    return {matched:up||down,direction:up?"CALL":down?"PUT":"WAIT"};
  }
  if(pattern==="risingWedge"||pattern==="fallingWedge"){
    const window=candles.slice(-30),high=regression(window.map(c=>c.high)),low=regression(window.map(c=>c.low));
    if(!high||!low)return {matched:false,direction:"WAIT"};
    const converging=Math.abs(high.slope-low.slope)>0&&Math.abs(high.slope-low.slope)<Math.max(Math.abs(high.slope),Math.abs(low.slope))*.8;
    const rising=high.slope>0&&low.slope>0&&converging,falling=high.slope<0&&low.slope<0&&converging;
    return {matched:pattern==="risingWedge"?rising&&bearish&&b.close<low.last:falling&&bullish&&b.close>high.last,direction:pattern==="risingWedge"?"PUT":"CALL"};
  }
  if(pattern==="channelPattern"||pattern==="bullChannel"||pattern==="bearChannel"){
    const window=candles.slice(-40),high=regression(window.map(c=>c.high)),low=regression(window.map(c=>c.low));
    if(!high||!low)return {matched:false,direction:"WAIT"};
    const width=high.last-low.last,parallel=Math.abs(high.slope-low.slope)<=Math.max(1e-12,Math.abs(high.slope),Math.abs(low.slope))*.45;
    const tolerance=Math.max((atr(candles,14)||Math.abs(b.close-b.open))*.2,Math.abs(b.close)*.0005),touchLow=b.close-low.last<=tolerance,touchHigh=high.last-b.close<=tolerance;
    const rising=high.slope>0&&low.slope>0,falling=high.slope<0&&low.slope<0;
    const valid=width>0&&parallel&&(pattern==="bullChannel"?rising:pattern==="bearChannel"?falling:true);
    return {matched:valid&&(touchLow||touchHigh||b.close>high.last||b.close<low.last),direction:b.close>high.last?"CALL":b.close<low.last?"PUT":touchLow?"CALL":touchHigh?"PUT":"WAIT"};
  }
  if(pattern==="rectangle"){
    const window=candles.slice(-30),old=candles.slice(-60,-30);if(!old.length)return {matched:false,direction:"WAIT"};
    const currentRange=Math.max(...window.map(c=>c.high))-Math.min(...window.map(c=>c.low)),oldRange=Math.max(...old.map(c=>c.high))-Math.min(...old.map(c=>c.low));
    const hi=Math.max(...window.slice(0,-1).map(c=>c.high)),lo=Math.min(...window.slice(0,-1).map(c=>c.low));
    return {matched:oldRange>0&&currentRange<oldRange*.7&&(b.close>hi||b.close<lo),direction:b.close>hi?"CALL":b.close<lo?"PUT":"WAIT"};
  }
  if(pattern==="cupHandle"||pattern==="invertedCupHandle"||pattern==="roundingBottom"||pattern==="roundingTop"){
    const window=candles.slice(-50);if(window.length<30)return {matched:false,direction:"WAIT"};
    const third=Math.floor(window.length/3),left=window.slice(0,third),middle=window.slice(third,third*2),right=window.slice(third*2,-1);
    const leftHigh=Math.max(...left.map(c=>c.high)),rightHigh=Math.max(...right.map(c=>c.high)),middleLow=Math.min(...middle.map(c=>c.low));
    const leftLow=Math.min(...left.map(c=>c.low)),rightLow=Math.min(...right.map(c=>c.low)),middleHigh=Math.max(...middle.map(c=>c.high));
    const tol=(Math.max(...window.map(c=>c.high))-Math.min(...window.map(c=>c.low)))*.08;
    if(pattern==="cupHandle"||pattern==="roundingBottom"){const formed=Math.abs(leftHigh-rightHigh)<=tol&&middleLow<Math.min(leftHigh,rightHigh)-tol;return {matched:formed&&(pattern==="roundingBottom"||b.close>rightHigh),direction:"CALL"};}
    const formed=Math.abs(leftLow-rightLow)<=tol&&middleHigh>Math.max(leftLow,rightLow)+tol;return {matched:formed&&(pattern==="roundingTop"||b.close<rightLow),direction:"PUT"};
  }
  if(pattern==="diamondPattern"){
    const window=candles.slice(-40),half=20,first=window.slice(0,half),second=window.slice(half,-1);
    const r1=Math.max(...first.map(c=>c.high))-Math.min(...first.map(c=>c.low)),r2=Math.max(...second.map(c=>c.high))-Math.min(...second.map(c=>c.low));
    const hi=Math.max(...second.map(c=>c.high)),lo=Math.min(...second.map(c=>c.low));
    return {matched:r2>r1*.5&&(b.close>hi||b.close<lo),direction:b.close>hi?"CALL":b.close<lo?"PUT":"WAIT"};
  }
  if(pattern==="trendChange"){
    const fast=ema(candles.map(c=>c.close),9),slow=ema(candles.map(c=>c.close),21),pf=ema(candles.slice(0,-1).map(c=>c.close),9),ps=ema(candles.slice(0,-1).map(c=>c.close),21);
    const d=fast==null||slow==null||pf==null||ps==null?"WAIT":crossover(fast,slow,pf,ps);return {matched:d!=="WAIT",direction:d};
  }
  if(pattern==="pennant")return patternMatch("flagPennant",candles,settings);
  if(pattern==="bullChannel")return patternMatch("channelPattern",candles,settings);
  if(pattern==="bearChannel")return patternMatch("channelPattern",candles,settings);
  if(pattern==="doubleTopBottom"||pattern==="doubleTop"||pattern==="doubleBottom"){
    const window=candles.slice(-40),peaks:number[]=[],troughs:number[]=[];
    for(let i=2;i<window.length-2;i++){if(window[i].high>window[i-1].high&&window[i].high>window[i+1].high)peaks.push(window[i].high);if(window[i].low<window[i-1].low&&window[i].low<window[i+1].low)troughs.push(window[i].low);}
    const top=peaks.slice(-2),bottom=troughs.slice(-2),tol=(Math.max(...window.map(c=>c.high))-Math.min(...window.map(c=>c.low)))*(Math.min(80,Math.max(5,Number(settings.tolerance)||25))/1000);
    if(pattern!=="doubleBottom"&&top.length===2&&Math.abs(top[0]-top[1])<=tol)return {matched:b.close<Math.min(top[0],top[1])&&bearish,direction:"PUT"};
    if(pattern!=="doubleTop"&&bottom.length===2&&Math.abs(bottom[0]-bottom[1])<=tol)return {matched:b.close>Math.max(bottom[0],bottom[1])&&bullish,direction:"CALL"};
    return {matched:false,direction:"WAIT"};
  }
  if(pattern==="triangle"||pattern==="triangleWedge"){
    const half=Math.floor(candles.length/2),older=candles.slice(-half*2,-half),recent=candles.slice(-half-1,-1);
    if(!older.length||!recent.length)return {matched:false,direction:"WAIT"};
    const oldRange=Math.max(...older.map(c=>c.high))-Math.min(...older.map(c=>c.low)),newRange=Math.max(...recent.map(c=>c.high))-Math.min(...recent.map(c=>c.low));
    const priorHigh=Math.max(...recent.map(c=>c.high)),priorLow=Math.min(...recent.map(c=>c.low));
    return {matched:oldRange>0&&newRange<oldRange*.7&&(b.close>priorHigh||b.close<priorLow),direction:b.close>priorHigh?"CALL":b.close<priorLow?"PUT":"WAIT"};
  }
  if(pattern==="flagPennant"){
    const pole=candles.slice(-20,-8),flag=candles.slice(-8,-1);if(pole.length<5||flag.length<4)return {matched:false,direction:"WAIT"};
    const move=pole[pole.length-1].close-pole[0].open,range=Math.max(...flag.map(c=>c.high))-Math.min(...flag.map(c=>c.low));
    const compact=range<Math.abs(move)*.65,up=move>0&&compact&&b.close>Math.max(...flag.map(c=>c.high)),down=move<0&&compact&&b.close<Math.min(...flag.map(c=>c.low));
    return {matched:up||down,direction:up?"CALL":down?"PUT":"WAIT"};
  }
  if(pattern==="breakoutRetest"){
    const base=candles.slice(-18,-6),recent=candles.slice(-6,-1);if(base.length<5)return {matched:false,direction:"WAIT"};
    const hi=Math.max(...base.map(c=>c.high)),lo=Math.min(...base.map(c=>c.low)),tol=(atr(candles,14)||Math.abs(b.close-b.open))*.2;
    const up=recent.some(c=>c.close>hi)&&b.low<=hi+tol&&bullish&&b.close>hi,down=recent.some(c=>c.close<lo)&&b.high>=lo-tol&&bearish&&b.close<lo;
    return {matched:up||down,direction:up?"CALL":down?"PUT":"WAIT"};
  }
  if(pattern==="falseBreakout"||pattern==="liquiditySweep"){
    const base=candles.slice(-21,-1);if(base.length<5)return {matched:false,direction:"WAIT"};
    const hi=Math.max(...base.map(c=>c.high)),lo=Math.min(...base.map(c=>c.low));
    const down=b.high>hi&&b.close<hi&&bearish,up=b.low<lo&&b.close>lo&&bullish;
    return {matched:down||up,direction:up?"CALL":down?"PUT":"WAIT"};
  }
  if(pattern==="heikenReversal"){
    const t=candles.slice(-4);if(t.length<4)return {matched:false,direction:"WAIT"};
    let haOpen=(t[0].open+t[0].close)/2,haClose=(t[0].open+t[0].high+t[0].low+t[0].close)/4;const colors:boolean[]=[];
    for(const c of t.slice(1)){const nextClose=(c.open+c.high+c.low+c.close)/4;haOpen=(haOpen+haClose)/2;haClose=nextClose;colors.push(haClose>haOpen);}
    const up=colors.slice(-3).filter(Boolean).length>=2&&!colors[0],down=colors.slice(-3).filter(v=>!v).length>=2&&colors[0];
    return {matched:up||down,direction:up?"CALL":down?"PUT":"WAIT"};
  }
  if(pattern==="orderBlock"){
    const window=candles.slice(-80);for(let i=window.length-2;i>=1;i--){const block=window[i],impulse=window[i+1],bull=block.close<block.open&&impulse.close>block.high,bear=block.close>block.open&&impulse.close<block.low;if((bull&&b.low<=block.high&&b.close>block.high)||(bear&&b.high>=block.low&&b.close<block.low))return {matched:true,direction:bull?"CALL":"PUT"};}
    return {matched:false,direction:"WAIT"};
  }
  if(pattern==="insideOutside"){
    const inside=b.high<a.high&&b.low>a.low,outside=b.high>a.high&&b.low<a.low;
    return {matched:inside||outside,direction:inside?"WAIT":bullish?"CALL":bearish?"PUT":"WAIT"};
  }
  return {matched:false,direction:"WAIT"};
}

export function selectCustomStrategyCandles(candles:Candle[],offset:number):Candle[]|null{
  if(![0,-1,-2].includes(offset))return null;
  const closed=candles.filter(c=>c.isClosed),forming=candles.filter(c=>!c.isClosed);
  // 0=current uses the live forming candle when available; fall back to latest closed only if feed has no live candle.
  if(offset===0)return forming.length?[...closed,forming[forming.length-1]]:closed;
  if(offset===-2)return closed.slice(0,Math.max(0,closed.length-1));
  return closed;
}

export function evaluateCustomStrategy(id:string,raw:unknown,context:{symbol:string;timeframe:Timeframe;candles:Candle[];now?:number;payout?:number|null;brokerClockOffsetSec?:number}):StrategySignal{
  const config=(raw&&typeof raw==="object"?raw:{}) as Config,support=customStrategyEngineSupport(raw),closedCandles=context.candles.filter(c=>c.isClosed),formingCandles=context.candles.filter(c=>!c.isClosed),useForming=String(config.entryMode||"closed")==="forming"&&formingCandles.length>0,candles=useForming?[...closedCandles,...formingCandles.slice(-1)]:closedCandles,last=candles[candles.length-1];
  const empty=(reason:string):StrategySignal=>({strategyId:id,symbol:context.symbol,direction:"WAIT",score:0,chartTimeframe:context.timeframe,suggestedExpirySeconds:null,reasons:[reason],evaluatedAt:context.now??Date.now(),dataThrough:last?.timestamp??0});
  if(!support.supported)return empty(support.reason||"CUSTOM_STRATEGY_UNSUPPORTED");
  const now=new Date((context.now??Date.now())+(Number(context.brokerClockOffsetSec)||0)*1000);
  const minutes=now.getUTCHours()*60+now.getUTCMinutes();
  const clock=(value:string,fallback:number)=>{const m=/^(\d{1,2}):(\d{2})$/.exec(value||"");return m?Math.min(1439,Number(m[1])*60+Number(m[2])):fallback;};
  const start=clock(String(config.startTime||"00:00"),0),end=clock(String(config.endTime||"23:59"),1439);
  if(start<=end?(minutes<start||minutes>end):(minutes<start&&minutes>end))return empty("CUSTOM_STRATEGY_OUTSIDE_TIME_WINDOW");
  const session=String(config.session||"any");
  const windows:Record<string,[number,number]>={asia:[0,9*60],london:[7*60,16*60],newyork:[13*60,22*60],overlap:[13*60,16*60]};
  if(session!=="any"){const [from,to]=windows[session]||[0,1440];if(minutes<from||minutes>=to)return empty("CUSTOM_STRATEGY_SESSION_FILTER");}
  if(TIMEFRAME_SECONDS[context.timeframe]!==Number(config.timeframe))return empty("CUSTOM_STRATEGY_TIMEFRAME_MISMATCH");
  const marketType=String(config.marketType||"all"),isOtc=context.symbol.toLowerCase().endsWith("_otc");
  if((marketType==="otc"&&!isOtc)||(marketType==="live"&&isOtc))return empty("CUSTOM_STRATEGY_MARKET_TYPE_MISMATCH");
  const baseSeconds=TIMEFRAME_SECONDS[context.timeframe];
  const requiredTargets=[...config.rules!.map(rule=>{const params=rule.params?parseRuleParams(rule.params):null;return strategyTargetSeconds(rule.indicator==="mtfTrend"?(params?.higherTf||rule.timeframe):rule.timeframe,baseSeconds);}),...(String(config.mtf||"off")==="off"?[]:[strategyTargetSeconds(config.mtf,baseSeconds)])];
  const largestRatio=Math.max(1,...requiredTargets.map(target=>target/baseSeconds));
  const minimum=Math.max(20,...config.rules!.map(r=>periodOf(r)+2),Math.ceil(20*largestRatio));
  if(closedCandles.length<minimum)return empty("CUSTOM_STRATEGY_HISTORY_REQUIRED:"+minimum);
  if(config.avoidChop===true&&!passesTrendEfficiencyFilter(candles))return empty("OTC_CHOP_FILTER_REJECTED");
  const filters=globalFilters(config,candles);if(!filters.pass)return empty(filters.reason||"GLOBAL_FILTER_REJECTED");
  if(String(config.mtf||"off")!=="off"){
    const mtfSeconds=strategyTargetSeconds(config.mtf,baseSeconds),higher=resampleCandles(closedCandles,baseSeconds,mtfSeconds);
    if(higher.length<22)return empty("CUSTOM_STRATEGY_MTF_HISTORY_REQUIRED");
    const baseFast=ema(candles.map(c=>c.close),9),baseSlow=ema(candles.map(c=>c.close),21);
    const highFast=ema(higher.map(c=>c.close),9),highSlow=ema(higher.map(c=>c.close),21);
    if(baseFast==null||baseSlow==null||highFast==null||highSlow==null)return empty("CUSTOM_STRATEGY_MTF_HISTORY_REQUIRED");
    if((baseFast>baseSlow)!==(highFast>highSlow))return empty("CUSTOM_STRATEGY_MTF_TREND_CONFLICT");
  }
  const results=config.rules!.map(rule=>{const ruleParams=rule.params?parseRuleParams(rule.params):null;const target=strategyTargetSeconds(rule.indicator==="mtfTrend"?(ruleParams?.higherTf||rule.timeframe):rule.timeframe,baseSeconds),ruleCandles=target===baseSeconds?candles:resampleCandles(closedCandles,baseSeconds,target);return {rule,result:evaluateRule(rule,ruleCandles,{...context,regime:String(config.regime||"any"),patternSettings:config.patternSettings||{}})};});
  const isFilterRule=({rule,result}:{rule:Rule;result:RuleResult})=>rule.signalMode==="filterOnly"||result.filterOnly===true;
  const rejected=results.find(item=>isFilterRule(item)&&!item.result.pass);if(rejected)return empty("CUSTOM_STRATEGY_FILTER_REJECTED:"+rejected.rule.indicator);
  let votes=results.filter(item=>!isFilterRule(item)&&item.result.direction!=="WAIT").map(({rule,result})=>{
    let direction=result.direction;if(rule.signalMode==="confirmBuy"&&direction!=="CALL")return null;if(rule.signalMode==="confirmSell"&&direction!=="PUT")return null;
    if(rule.signalMode==="reversal")direction=direction==="CALL"?"PUT":"CALL";return {direction,weight:Math.max(1,Math.min(20,Number(rule.weight)||1)),group:String(rule.group||"A")};
  }).filter((v):v is {direction:"CALL"|"PUT";weight:number;group:string}=>Boolean(v));
  const logic=String(config.logic||"score"),confirmations=Math.max(1,Number(config.confirmations)||1);
  if(logic==="groups"){
    const groupNames=[...new Set(results.filter(item=>!isFilterRule(item)).map(({rule})=>String(rule.group||"A")))];
    const groupVotes=groupNames.map(group=>votes.filter(v=>v.group===group));
    if(groupVotes.some(g=>!g.length))return empty("CUSTOM_STRATEGY_GROUP_UNCONFIRMED");
    const directions=groupVotes.map(g=>{const c=g.filter(v=>v.direction==="CALL").reduce((n,v)=>n+v.weight,0),p=g.filter(v=>v.direction==="PUT").reduce((n,v)=>n+v.weight,0);return c>p?"CALL":p>c?"PUT":"WAIT";});
    if(directions.some(d=>d==="WAIT")||directions.some(d=>d!==directions[0]))return empty("CUSTOM_STRATEGY_GROUP_CONFLICT");
  }
  if(!votes.length)return empty("CUSTOM_STRATEGY_NO_DIRECTION");
  const callScore=votes.filter(v=>v.direction==="CALL").reduce((n,v)=>n+v.weight,0),putScore=votes.filter(v=>v.direction==="PUT").reduce((n,v)=>n+v.weight,0);
  let direction:Direction=callScore>putScore?"CALL":putScore>callScore?"PUT":"WAIT";
  if(logic==="all"&&(votes.length!==results.filter(item=>!isFilterRule(item)).length||votes.some(v=>v.direction!==direction)))direction="WAIT";
  if(logic==="any"&&!votes.length)direction="WAIT";
  if(votes.length<confirmations)direction="WAIT";
  if((config.direction==="buy"||config.direction==="call")&&direction==="PUT")direction="WAIT";
  if((config.direction==="sell"||config.direction==="put")&&direction==="CALL")direction="WAIT";
  const trendFilter=String(config.trendFilter||"off");
  if(trendFilter!=="off"&&direction!=="WAIT"){
    const closes=candles.map(c=>c.close),fast=ema(closes,9),slow=ema(closes,21),trend=fast==null||slow==null?"WAIT":fast>slow?"CALL":fast<slow?"PUT":"WAIT";
    if(trend==="WAIT")return empty("TREND_FILTER_HISTORY");
    const strength=adxApprox(candles,14)?.adx??0;
    if((trendFilter==="with"&&direction!==trend)||(trendFilter==="counter"&&direction===trend)||(trendFilter==="adaptive"&&strength>=25&&direction!==trend))return empty("TREND_FILTER_REJECTED");
  }
  const patterns=Array.isArray(config.patterns)?config.patterns:[];if(patterns.length){
    const patternWindow=candles.slice(-Math.min(100,Math.max(10,Number(config.patternSettings?.lookback)||100)));
    const matches=patterns.map((name:string)=>({name,...patternMatch(name,patternWindow,config.patternSettings||{})}));
    const role=String(config.patternSettings?.role||"confirm"),matched=matches.filter(x=>x.matched);
    if(role==="filter"&&!matched.length)return empty("CUSTOM_STRATEGY_PATTERN_FILTER_REJECTED");
    if(role!=="filter"&&!matched.length)return empty("CUSTOM_STRATEGY_PATTERN_NOT_CONFIRMED");
    const directional=matched.map(x=>x.direction).filter(x=>x!=="WAIT");
    if(role==="primary"&&directional.length){const pc=directional.filter(x=>x==="CALL").length,ps=directional.filter(x=>x==="PUT").length;direction=pc>ps?"CALL":ps>pc?"PUT":"WAIT";}
    else if(role==="confirm"&&directional.length&&(direction==="WAIT"||!directional.includes(direction)))return empty("CUSTOM_STRATEGY_PATTERN_DIRECTION_CONFLICT");
  }
  const score=direction==="WAIT"?0:Math.round(Math.max(callScore,putScore)/Math.max(1,callScore+putScore)*100);
  const duration=Math.max(1,Math.min(86400,Number(config.expiration)||60));
  return {strategyId:id,symbol:context.symbol,direction,score,chartTimeframe:context.timeframe,suggestedExpirySeconds:direction==="WAIT"?null:duration,
    reasons:[...results.map(({rule,result})=>`${rule.indicator}:${result.reason} ${result.direction}`),...patterns.map(p=>`pattern:${p}`)],evaluatedAt:context.now??Date.now(),dataThrough:last?.timestamp??0};
}
