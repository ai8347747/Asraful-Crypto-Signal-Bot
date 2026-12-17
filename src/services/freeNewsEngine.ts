/**
 * Keyless Free News, Macro Calendar & Market Sentiment Engine
 * Connects 5 real-time free public APIs with CORS-safe server proxy + direct fallbacks:
 *  1. US High-Impact Economic Calendar (https://nfs.faireconomy.media/ff_calendar_thisweek.json)
 *  2. Crypto Fear & Greed Index (https://api.alternative.me/fng/?limit=1)
 *  3. Live Breaking Crypto News (https://min-api.cryptocompare.com/data/v2/news/?lang=EN)
 *  4. Global Market & BTC Dominance (https://api.coinlore.net/api/global/)
 *  5. Live Futures Funding & OI Skew (https://fapi.binance.com/fapi/v1/premiumIndex)
 */

export const MACRO_LOCK_WINDOW_MS = 30 * 60 * 1000; // 30m before to 30m after any USD High-Impact release
export const EXTREME_GREED_THRESHOLD = 80; // Warn or tighten filters on LONG entries when F&G > 80

export interface MacroEconomicEvent {
  title: string;
  country: string;
  impact: string;
  dateIso: string;
  timestampMs: number;
  dhakaTime: string;
  forecast?: string;
  previous?: string;
  isWithinLockWindow: boolean;
}

export interface FearGreedSnapshot {
  score: number; // 0 - 100
  label: string; // Extreme Fear | Fear | Neutral | Greed | Extreme Greed
  timestampMs: number;
  cautionHighGreed: boolean; // score > 80
}

export type NewsSentimentTag = 'BULLISH' | 'BEARISH' | 'ALERT' | 'NEUTRAL';

export interface ClassifiedNewsItem {
  id: string;
  title: string;
  source: string;
  url?: string;
  publishedAt: number;
  ageLabel: string;
  coins: string[]; // Base coin tickers e.g. ['BTC', 'ETH', 'SOL']
  tag: NewsSentimentTag;
  isSecurityAlert: boolean;
  isBullishCatalyst: boolean;
  matchedKeyword?: string;
}

export interface GlobalMarketSnapshot {
  btcDominancePct: number;
  mcapChange24hPct: number;
  totalMcapUsd: number;
  regime: 'Altseason Rotation' | 'BTC Dominance Squeeze' | 'Balanced Rotation';
}

export interface FundingSkewInfo {
  symbol: string;
  fundingRatePct: number;
  nextFundingTime?: number;
  status: 'CROWDED_LONG' | 'CROWDED_SHORT' | 'NEUTRAL';
  label: string;
}

export interface NewsSentinelSnapshot {
  fetchedAt: number;
  sourcesOnline: {
    calendar: boolean;
    fng: boolean;
    news: boolean;
    global: boolean;
    funding: boolean;
  };
  usdHighImpactEvents: MacroEconomicEvent[];
  macroLockActive: boolean;
  macroLockEvent?: MacroEconomicEvent;
  nextHighImpactEvent?: MacroEconomicEvent;
  macroStatusShort: string;
  fng: FearGreedSnapshot | null;
  topHeadlines: ClassifiedNewsItem[];
  allHeadlines: ClassifiedNewsItem[];
  securityBlockedCoins: Record<string, ClassifiedNewsItem>;
  bullishCatalystCoins: Record<string, ClassifiedNewsItem>;
  globalMarket: GlobalMarketSnapshot | null;
  fundingBySymbol: Record<string, { fundingRatePct: number; nextFundingTime?: number }>;
}

export interface NewsMacroGateResult {
  allowed: boolean;
  blockedReason?: string;
  warnings: string[];
  macroLockActive: boolean;
  securityBlockActive: boolean;
  bullishCatalystTag?: string;
  fngScore: number | null;
  fngLabel: string;
  macroStatus: string;
  coinNewsStatus: string;
  fundingSkew?: FundingSkewInfo;
  btcDominanceLabel?: string;
  /** Exact clean summary line for Dashboard cards & Telegram alerts */
  newsMacroLine: string;
}

// Tracked coin ticker dictionary & aliases for accurate headline scanning
const COIN_ALIASES: Record<string, string[]> = {
  BTC: ['BTC', 'BITCOIN'],
  ETH: ['ETH', 'ETHEREUM', 'ETHER'],
  SOL: ['SOL', 'SOLANA'],
  BNB: ['BNB', 'BINANCE COIN'],
  XRP: ['XRP', 'RIPPLE'],
  DOGE: ['DOGE', 'DOGECOIN'],
  ADA: ['ADA', 'CARDANO'],
  AVAX: ['AVAX', 'AVALANCHE'],
  LINK: ['LINK', 'CHAINLINK'],
  TON: ['TON', 'TONCOIN'],
  ONDO: ['ONDO'],
  SUI: ['SUI'],
  PEPE: ['PEPE'],
  WIF: ['WIF', 'DOGWIFHAT'],
  RENDER: ['RENDER', 'RNDR'],
  APT: ['APT', 'APTOS'],
  ARB: ['ARB', 'ARBITRUM'],
  OP: ['OPTIMISM'],
  NEAR: ['NEAR'],
  INJ: ['INJ', 'INJECTIVE'],
  FET: ['FET'],
  TIA: ['TIA', 'CELESTIA'],
  DOT: ['DOT', 'POLKADOT'],
  LTC: ['LTC', 'LITECOIN'],
  BCH: ['BCH', 'BITCOIN CASH'],
  UNI: ['UNI', 'UNISWAP'],
  AAVE: ['AAVE'],
  ATOM: ['ATOM', 'COSMOS'],
  FIL: ['FIL', 'FILECOIN'],
  HBAR: ['HBAR', 'HEDERA'],
  SHIB: ['SHIB', 'SHIBA'],
  TRX: ['TRX', 'TRON'],
  SEI: ['SEI'],
  JUP: ['JUP', 'JUPITER'],
  ENA: ['ENA', 'ETHENA'],
  PENDLE: ['PENDLE'],
  TAO: ['TAO', 'BITTENSOR'],
  WLD: ['WLD', 'WORLDCOIN'],
  BONK: ['BONK'],
  FLOKI: ['FLOKI'],
  MATIC: ['MATIC', 'POL', 'POLYGON'],
};

const EMERGENCY_SECURITY_KEYWORDS: { keyword: string; regex: RegExp }[] = [
  { keyword: 'Hack', regex: /\b(hack|hacked|hacking|hacker|breach)\b/i },
  { keyword: 'Exploit', regex: /\b(exploit|exploited|exploiter|drained|drain)\b/i },
  { keyword: 'Delist', regex: /\b(delist|delisted|delisting|removed from)\b/i },
  { keyword: 'Outage', regex: /\b(outage|halted|network halt|chain halt|downtime)\b/i },
  { keyword: 'Insolvency', regex: /\b(insolvency|insolvent|bankrupt|bankruptcy|freeze withdrawals|halts withdrawals)\b/i },
];

const BULLISH_CATALYST_KEYWORDS: { keyword: string; regex: RegExp }[] = [
  { keyword: 'ETF', regex: /\b(etf|spot etf|etf inflow|etf filing)\b/i },
  { keyword: 'Approval', regex: /\b(approval|approved|greenlight|sec clears)\b/i },
  { keyword: 'Listing', regex: /\b(listing|listed on|new listing|launches perpetual)\b/i },
  { keyword: 'Mainnet', regex: /\b(mainnet|upgrade live|v2 launch)\b/i },
  { keyword: 'Partnership', regex: /\b(partnership|partners with|integrates with|collaboration)\b/i },
  { keyword: 'Burn', regex: /\b(token burn|burns|supply burn|buyback)\b/i },
];

const BEARISH_KEYWORDS = /\b(lawsuit|sec sues|sec charges|crackdown|ban|banned|crash|plunge|liquidation cascade|dump|selloff|sell-off|rug pull|fraud|indicted|fine|penalty|bearish)\b/i;

const SECURITY_LOOKBACK_MS = 24 * 60 * 60 * 1000; // 24h emergency block window

let cachedSnapshot: NewsSentinelSnapshot | null = null;
let inFlightFetch: Promise<NewsSentinelSnapshot> | null = null;

/**
 * Validates external article links so only safe http(s) URLs can be rendered as hrefs.
 */
export function sanitizeExternalUrl(raw?: string): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/**
 * Formats a Unix millisecond timestamp strictly in Asia/Dhaka time (UTC+6).
 */
export function formatDhakaMacroTime(timestampMs: number): string {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return 'TBA';
  try {
    const d = new Date(timestampMs);
    const fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Dhaka',
      weekday: 'short',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
    return `${fmt.format(d)} (Asia/Dhaka)`;
  } catch {
    return new Date(timestampMs).toUTCString();
  }
}

/**
 * Formats live countdown (e.g. "1h 24m 09s" or "RELEASED 12m AGO").
 */
export function formatMacroCountdown(targetMs: number, nowMs = Date.now()): string {
  const diff = targetMs - nowMs;
  const abs = Math.abs(diff);
  const totalSec = Math.floor(abs / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;

  const timeStr =
    days > 0
      ? `${days}d ${hours}h ${mins}m`
      : hours > 0
      ? `${hours}h ${mins}m ${String(secs).padStart(2, '0')}s`
      : `${mins}m ${String(secs).padStart(2, '0')}s`;

  if (diff < 0) {
    return `${timeStr} ago`;
  }
  return `in ${timeStr}`;
}

function formatAgeShort(publishedMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - publishedMs) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function extractCoinsFromHeadline(title: string, categories = '', tags = ''): string[] {
  const found = new Set<string>();
  const combinedUpper = `${title} ${categories} ${tags}`.toUpperCase();
  const titleUpper = title.toUpperCase();

  for (const [ticker, aliases] of Object.entries(COIN_ALIASES)) {
    for (const alias of aliases) {
      const pattern = new RegExp(`(?:^|[^A-Z0-9])${alias}(?:$|[^A-Z0-9])`);
      // Match short aliases (<=3 chars) in title/categories/tags with strict word boundary
      if (alias.length <= 3) {
        if (pattern.test(titleUpper) || categories.toUpperCase().split('|').includes(alias)) {
          found.add(ticker);
          break;
        }
      } else if (pattern.test(combinedUpper)) {
        found.add(ticker);
        break;
      }
    }
  }
  return Array.from(found);
}

function decodeEntitiesSafe(raw: string): string {
  return String(raw || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    })
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCharCode(code) : '';
    })
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function classifyNewsItem(raw: any, nowMs: number): ClassifiedNewsItem {
  const title = decodeEntitiesSafe(String(raw?.title || ''));
  const categories = decodeEntitiesSafe(String(raw?.categories || ''));
  const tags = decodeEntitiesSafe(String(raw?.tags || ''));
  const publishedAt =
    typeof raw?.publishedOn === 'number' && raw.publishedOn > 0
      ? raw.publishedOn
      : typeof raw?.published_on === 'number' && raw.published_on > 0
      ? raw.published_on * 1000
      : nowMs;

  const coins = extractCoinsFromHeadline(title, categories, tags);

  // 1. Emergency Security Block keywords take highest priority
  for (const rule of EMERGENCY_SECURITY_KEYWORDS) {
    if (rule.regex.test(title)) {
      return {
        id: String(raw?.id || `${publishedAt}_${title.slice(0, 16)}`),
        title,
        source: String(raw?.source || raw?.source_info?.name || 'CryptoCompare'),
        url: sanitizeExternalUrl(raw?.url),
        publishedAt,
        ageLabel: formatAgeShort(publishedAt, nowMs),
        coins,
        tag: 'ALERT',
        isSecurityAlert: true,
        isBullishCatalyst: false,
        matchedKeyword: rule.keyword,
      };
    }
  }

  // 2. Bullish Catalyst keywords
  for (const rule of BULLISH_CATALYST_KEYWORDS) {
    if (rule.regex.test(title)) {
      return {
        id: String(raw?.id || `${publishedAt}_${title.slice(0, 16)}`),
        title,
        source: String(raw?.source || raw?.source_info?.name || 'CryptoCompare'),
        url: sanitizeExternalUrl(raw?.url),
        publishedAt,
        ageLabel: formatAgeShort(publishedAt, nowMs),
        coins,
        tag: 'BULLISH',
        isSecurityAlert: false,
        isBullishCatalyst: true,
        matchedKeyword: rule.keyword,
      };
    }
  }

  // 3. Bearish market/regulatory headlines
  if (BEARISH_KEYWORDS.test(title)) {
    return {
      id: String(raw?.id || `${publishedAt}_${title.slice(0, 16)}`),
      title,
      source: String(raw?.source || raw?.source_info?.name || 'CryptoCompare'),
      url: sanitizeExternalUrl(raw?.url),
      publishedAt,
      ageLabel: formatAgeShort(publishedAt, nowMs),
      coins,
      tag: 'BEARISH',
      isSecurityAlert: false,
      isBullishCatalyst: false,
    };
  }

  return {
    id: String(raw?.id || `${publishedAt}_${title.slice(0, 16)}`),
    title,
    source: String(raw?.source || raw?.source_info?.name || 'CryptoCompare'),
    url: sanitizeExternalUrl(raw?.url),
    publishedAt,
    ageLabel: formatAgeShort(publishedAt, nowMs),
    coins,
    tag: 'NEUTRAL',
    isSecurityAlert: false,
    isBullishCatalyst: false,
  };
}

function classifyGlobalRegime(btcD: number, mcapChange24h: number): GlobalMarketSnapshot['regime'] {
  if (btcD >= 57.5) return 'BTC Dominance Squeeze';
  if (btcD <= 52.0 && mcapChange24h >= 0) return 'Altseason Rotation';
  if (btcD < 54.5 && mcapChange24h >= 1.5) return 'Altseason Rotation';
  return 'Balanced Rotation';
}

function buildSnapshotFromPayload(payload: any, nowMs = Date.now()): NewsSentinelSnapshot {
  const rawCalendar: any[] = Array.isArray(payload?.calendar) ? payload.calendar : [];
  const usdHighImpactEvents: MacroEconomicEvent[] = rawCalendar
    .filter(
      (ev) =>
        String(ev?.country || '').toUpperCase() === 'USD' &&
        String(ev?.impact || '').toLowerCase() === 'high'
    )
    .map((ev) => {
      const ts = Date.parse(String(ev?.date || ''));
      const validTs = Number.isFinite(ts) ? ts : 0;
      const isWithinLockWindow = validTs > 0 && Math.abs(nowMs - validTs) <= MACRO_LOCK_WINDOW_MS;
      return {
        title: String(ev?.title || 'US High-Impact Release').replace(/[<>]/g, '').trim(),
        country: 'USD',
        impact: 'High',
        dateIso: String(ev?.date || ''),
        timestampMs: validTs,
        dhakaTime: formatDhakaMacroTime(validTs),
        forecast: ev?.forecast ? String(ev.forecast).replace(/[<>]/g, '') : undefined,
        previous: ev?.previous ? String(ev.previous).replace(/[<>]/g, '') : undefined,
        isWithinLockWindow,
      };
    })
    .filter((ev) => ev.timestampMs > 0)
    .sort((a, b) => a.timestampMs - b.timestampMs);

  const macroLockEvent = usdHighImpactEvents.find((ev) => ev.isWithinLockWindow);
  const macroLockActive = Boolean(macroLockEvent);
  const nextHighImpactEvent =
    macroLockEvent ||
    usdHighImpactEvents.find((ev) => ev.timestampMs >= nowMs - MACRO_LOCK_WINDOW_MS);

  let macroStatusShort = 'Clear';
  if (macroLockActive && macroLockEvent) {
    macroStatusShort = `NEWS LOCK (${macroLockEvent.title})`;
  } else if (nextHighImpactEvent) {
    const minsAway = Math.round((nextHighImpactEvent.timestampMs - nowMs) / 60000);
    if (minsAway > 0 && minsAway <= 180) {
      macroStatusShort = `Caution (${nextHighImpactEvent.title} in ${minsAway}m)`;
    } else {
      macroStatusShort = `Clear (Next: ${nextHighImpactEvent.title})`;
    }
  }

  let fng: FearGreedSnapshot | null = null;
  if (payload?.fng && typeof payload.fng.score === 'number') {
    const score = Math.min(100, Math.max(0, Math.round(payload.fng.score)));
    fng = {
      score,
      label: String(payload.fng.label || 'Neutral'),
      timestampMs: Number(payload.fng.timestampMs) || nowMs,
      cautionHighGreed: score > EXTREME_GREED_THRESHOLD,
    };
  }

  const rawNews: any[] = Array.isArray(payload?.news) ? payload.news : [];
  const allHeadlines = rawNews
    .map((item) => classifyNewsItem(item, nowMs))
    .filter((item) => item.title.length > 0)
    .sort((a, b) => b.publishedAt - a.publishedAt);

  const topHeadlines = allHeadlines.slice(0, 5);

  const securityBlockedCoins: Record<string, ClassifiedNewsItem> = {};
  const bullishCatalystCoins: Record<string, ClassifiedNewsItem> = {};

  for (const item of allHeadlines) {
    const ageMs = nowMs - item.publishedAt;
    if (item.isSecurityAlert && ageMs <= SECURITY_LOOKBACK_MS) {
      for (const coin of item.coins) {
        if (!securityBlockedCoins[coin]) {
          securityBlockedCoins[coin] = item;
        }
      }
    }
    if (item.isBullishCatalyst && ageMs <= 48 * 60 * 60 * 1000) {
      for (const coin of item.coins) {
        if (!bullishCatalystCoins[coin]) {
          bullishCatalystCoins[coin] = item;
        }
      }
    }
  }

  let globalMarket: GlobalMarketSnapshot | null = null;
  if (payload?.globalMarket && typeof payload.globalMarket.btcDominancePct === 'number') {
    const btcD = Number(payload.globalMarket.btcDominancePct);
    const mcapChange = Number(payload.globalMarket.mcapChange24hPct) || 0;
    globalMarket = {
      btcDominancePct: btcD,
      mcapChange24hPct: mcapChange,
      totalMcapUsd: Number(payload.globalMarket.totalMcapUsd) || 0,
      regime: classifyGlobalRegime(btcD, mcapChange),
    };
  }

  const fundingBySymbol: Record<string, { fundingRatePct: number; nextFundingTime?: number }> =
    payload?.fundingBySymbol && typeof payload.fundingBySymbol === 'object'
      ? payload.fundingBySymbol
      : {};

  return {
    fetchedAt: Number(payload?.fetchedAt) || nowMs,
    sourcesOnline: {
      calendar: Boolean(payload?.sourcesOnline?.calendar),
      fng: Boolean(payload?.sourcesOnline?.fng),
      news: Boolean(payload?.sourcesOnline?.news),
      global: Boolean(payload?.sourcesOnline?.global),
      funding: Boolean(payload?.sourcesOnline?.funding),
    },
    usdHighImpactEvents,
    macroLockActive,
    macroLockEvent,
    nextHighImpactEvent,
    macroStatusShort,
    fng,
    topHeadlines,
    allHeadlines,
    securityBlockedCoins,
    bullishCatalystCoins,
    globalMarket,
    fundingBySymbol,
  };
}

function parseRssXmlToNewsObjects(xmlText: string, defaultSource: string, nowMs: number): any[] {
  const items: any[] = [];
  const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = itemRegex.exec(xmlText)) !== null && items.length < 20) {
    const block = match[1];
    const titleMatch = block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    const linkMatch = block.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i);
    const pubMatch = block.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i);
    const categories: string[] = [];
    const catRegex = /<category\b[^>]*>([\s\S]*?)<\/category>/gi;
    let cMatch: RegExpExecArray | null;
    while ((cMatch = catRegex.exec(block)) !== null) {
      const cat = decodeEntitiesSafe(cMatch[1]);
      if (cat) categories.push(cat);
    }
    const title = decodeEntitiesSafe(titleMatch?.[1] || '');
    const url = decodeEntitiesSafe(linkMatch?.[1] || '');
    const pubMs = pubMatch?.[1] ? Date.parse(pubMatch[1].trim()) : nowMs;
    const publishedOn = Number.isFinite(pubMs) && pubMs > 0 ? pubMs : nowMs;
    if (!title) continue;
    items.push({
      id: `${defaultSource}_${publishedOn}_${items.length}`,
      title,
      categories: categories.join('|'),
      tags: categories.join('|'),
      source: defaultSource,
      url,
      publishedOn,
    });
  }
  return items;
}

async function fetchBreakingCryptoNewsDirect(now = Date.now()): Promise<any[]> {
  const safeJson = async (url: string, timeoutMs = 4500) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!r.ok) return null;
      return await r.json();
    } catch {
      clearTimeout(timer);
      return null;
    }
  };

  const safeText = async (url: string, timeoutMs = 4500) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!r.ok) return null;
      return await r.text();
    } catch {
      clearTimeout(timer);
      return null;
    }
  };

  const newsUrl = 'https://min-api.cryptocompare.com/data/v2/news/?lang=EN';

  // 1. Direct CryptoCompare
  const directCc = await safeJson(newsUrl, 4000);
  if (Array.isArray(directCc?.Data) && directCc.Data.length > 0) {
    return directCc.Data.slice(0, 40);
  }

  // 2. CORS-safe allorigins.win proxy fallback for CryptoCompare
  const allOriginsCc = await safeJson(`https://api.allorigins.win/raw?url=${encodeURIComponent(newsUrl)}`, 4000);
  if (Array.isArray(allOriginsCc?.Data) && allOriginsCc.Data.length > 0) {
    return allOriginsCc.Data.slice(0, 40);
  }

  // 3. Keyless CORS-safe live crypto news JSON/RSS fallback (Cointelegraph + Decrypt)
  const [ctRss2Json, decryptRss2Json] = await Promise.all([
    safeJson(`https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent('https://cointelegraph.com/rss')}`, 5000),
    safeJson(`https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent('https://decrypt.co/feed')}`, 5000),
  ]);

  const rssItems: any[] = [];
  for (const [feedRes, label] of [
    [ctRss2Json, 'Cointelegraph'],
    [decryptRss2Json, 'Decrypt'],
  ] as const) {
    if (Array.isArray(feedRes?.items)) {
      for (const item of feedRes.items) {
        const pubMs = item?.pubDate ? Date.parse(String(item.pubDate).replace(' ', 'T') + 'Z') : now;
        rssItems.push({
          id: String(item?.guid || item?.link || `${label}_${rssItems.length}`),
          title: String(item?.title || ''),
          categories: Array.isArray(item?.categories) ? item.categories.join('|') : '',
          tags: Array.isArray(item?.categories) ? item.categories.join('|') : '',
          source: label,
          url: String(item?.link || ''),
          publishedOn: Number.isFinite(pubMs) && pubMs > 0 ? pubMs : now,
        });
      }
    }
  }

  if (rssItems.length > 0) {
    return rssItems.sort((a, b) => b.publishedOn - a.publishedOn).slice(0, 40);
  }

  // 4. Last-resort allorigins raw XML proxy for Cointelegraph RSS
  const ctXml = await safeText(
    `https://api.allorigins.win/raw?url=${encodeURIComponent('https://cointelegraph.com/rss')}`,
    5000
  );
  if (ctXml) {
    return parseRssXmlToNewsObjects(ctXml, 'Cointelegraph', now);
  }

  return [];
}

async function fetchDirectPublicFallbacks(): Promise<NewsSentinelSnapshot> {
  const now = Date.now();
  const safeFetch = async (url: string, timeoutMs = 5000) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const r = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!r.ok) return null;
      return await r.json();
    } catch {
      clearTimeout(timer);
      return null;
    }
  };

  const [calRaw, fngRaw, news, globalRaw, fundingRaw] = await Promise.all([
    safeFetch('https://nfs.faireconomy.media/ff_calendar_thisweek.json'),
    safeFetch('https://api.alternative.me/fng/?limit=1'),
    fetchBreakingCryptoNewsDirect(now),
    safeFetch('https://api.coinlore.net/api/global/'),
    safeFetch('https://fapi.binance.com/fapi/v1/premiumIndex'),
  ]);

  let fng = null;
  if (Array.isArray(fngRaw?.data) && fngRaw.data.length > 0) {
    const item = fngRaw.data[0];
    const score = Number(item?.value);
    if (Number.isFinite(score)) {
      fng = {
        score: Math.min(100, Math.max(0, Math.round(score))),
        label: String(item?.value_classification || 'Neutral'),
        timestampMs: Number(item?.timestamp) ? Number(item.timestamp) * 1000 : now,
      };
    }
  }

  let globalMarket = null;
  if (Array.isArray(globalRaw) && globalRaw.length > 0) {
    const g = globalRaw[0];
    const btcD = parseFloat(g?.btc_d);
    if (Number.isFinite(btcD)) {
      globalMarket = {
        btcDominancePct: Number(btcD.toFixed(2)),
        mcapChange24hPct: parseFloat(g?.mcap_change) || 0,
        totalMcapUsd: parseFloat(g?.total_mcap) || 0,
      };
    }
  }

  const fundingBySymbol: Record<string, { fundingRatePct: number; nextFundingTime?: number }> = {};
  if (Array.isArray(fundingRaw)) {
    for (const row of fundingRaw) {
      const sym = String(row?.symbol || '').toUpperCase();
      if (!sym.endsWith('USDT')) continue;
      const rate = parseFloat(row?.lastFundingRate);
      if (Number.isFinite(rate)) {
        fundingBySymbol[sym] = {
          fundingRatePct: Number((rate * 100).toFixed(4)),
          nextFundingTime: Number(row?.nextFundingTime) || undefined,
        };
      }
    }
  }

  const calendar = Array.isArray(calRaw) ? calRaw : [];

  return buildSnapshotFromPayload(
    {
      fetchedAt: now,
      sourcesOnline: {
        calendar: Array.isArray(calRaw),
        fng: fng !== null,
        news: news.length > 0,
        global: globalMarket !== null,
        funding: Array.isArray(fundingRaw),
      },
      calendar,
      fng,
      news,
      globalMarket,
      fundingBySymbol,
    },
    now
  );
}

/**
 * Fetches live data from all 5 free keyless public APIs via our CORS-safe server proxy
 * (`/api/news/sentinel`) with automatic direct browser + allorigins + RSS fallbacks.
 */
export async function fetchNewsSentinelSnapshot(forceRefresh = false): Promise<NewsSentinelSnapshot> {
  const cacheTtlMs = cachedSnapshot && cachedSnapshot.topHeadlines.length > 0 ? 45_000 : 8_000;
  if (!forceRefresh && cachedSnapshot && Date.now() - cachedSnapshot.fetchedAt < cacheTtlMs) {
    return reevaluateMacroLockWindow(cachedSnapshot);
  }
  if (!forceRefresh && inFlightFetch) {
    return inFlightFetch;
  }

  inFlightFetch = (async () => {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8500);
      const res = await fetch(`/api/news/sentinel${forceRefresh ? '?refresh=1' : ''}`, {
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        if (!Array.isArray(data?.news) || data.news.length === 0) {
          const clientNews = await fetchBreakingCryptoNewsDirect(Date.now());
          if (clientNews.length > 0) {
            data.news = clientNews;
            if (data.sourcesOnline) data.sourcesOnline.news = true;
          }
        }
        const snap = buildSnapshotFromPayload(data, Date.now());
        cachedSnapshot = snap;
        return snap;
      }
    } catch {
      // Fall through to CORS-safe direct public APIs
    }

    const fallbackSnap = await fetchDirectPublicFallbacks();
    cachedSnapshot = fallbackSnap;
    return fallbackSnap;
  })();

  try {
    return await inFlightFetch;
  } finally {
    inFlightFetch = null;
  }
}

/**
 * Synchronous accessor for the latest News & Macro Sentinel snapshot, dynamically refreshing
 * the ±30 minute USD High-Impact NEWS LOCK check against the current wall clock.
 */
export function getCachedNewsSentinelSnapshot(): NewsSentinelSnapshot | null {
  if (!cachedSnapshot) return null;
  return reevaluateMacroLockWindow(cachedSnapshot);
}

function reevaluateMacroLockWindow(snap: NewsSentinelSnapshot): NewsSentinelSnapshot {
  const nowMs = Date.now();
  const updatedEvents = snap.usdHighImpactEvents.map((ev) => ({
    ...ev,
    isWithinLockWindow: ev.timestampMs > 0 && Math.abs(nowMs - ev.timestampMs) <= MACRO_LOCK_WINDOW_MS,
  }));
  const macroLockEvent = updatedEvents.find((ev) => ev.isWithinLockWindow);
  const macroLockActive = Boolean(macroLockEvent);
  const nextHighImpactEvent =
    macroLockEvent || updatedEvents.find((ev) => ev.timestampMs >= nowMs - MACRO_LOCK_WINDOW_MS);

  let macroStatusShort = 'Clear';
  if (macroLockActive && macroLockEvent) {
    macroStatusShort = `NEWS LOCK (${macroLockEvent.title} • ${macroLockEvent.dhakaTime || formatDhakaMacroTime(macroLockEvent.timestampMs)})`;
  } else if (nextHighImpactEvent) {
    const minsAway = Math.round((nextHighImpactEvent.timestampMs - nowMs) / 60000);
    if (minsAway > 0 && minsAway <= 180) {
      macroStatusShort = `Caution (${nextHighImpactEvent.title} @ ${nextHighImpactEvent.dhakaTime || formatDhakaMacroTime(nextHighImpactEvent.timestampMs)})`;
    } else {
      macroStatusShort = `Clear (Next: ${nextHighImpactEvent.title} @ ${nextHighImpactEvent.dhakaTime || formatDhakaMacroTime(nextHighImpactEvent.timestampMs)})`;
    }
  }

  return {
    ...snap,
    usdHighImpactEvents: updatedEvents,
    macroLockActive,
    macroLockEvent,
    nextHighImpactEvent,
    macroStatusShort,
  };
}

/**
 * Evaluates live Binance Futures funding skew for any USDT pair from the cached premiumIndex map.
 */
export function getLiveFundingSkew(
  symbol: string,
  overrideFundingRatePct?: number,
  snapshot: NewsSentinelSnapshot | null = getCachedNewsSentinelSnapshot()
): FundingSkewInfo | undefined {
  const sym = symbol.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const entry = snapshot?.fundingBySymbol?.[sym];
  const rate =
    typeof overrideFundingRatePct === 'number' && Number.isFinite(overrideFundingRatePct)
      ? overrideFundingRatePct
      : entry?.fundingRatePct;

  if (typeof rate !== 'number' || !Number.isFinite(rate)) return undefined;

  if (rate >= 0.05) {
    return {
      symbol: sym,
      fundingRatePct: rate,
      nextFundingTime: entry?.nextFundingTime,
      status: 'CROWDED_LONG',
      label: `Crowded Longs (+${rate.toFixed(4)}% · Long Squeeze Risk)`,
    };
  }
  if (rate <= -0.05) {
    return {
      symbol: sym,
      fundingRatePct: rate,
      nextFundingTime: entry?.nextFundingTime,
      status: 'CROWDED_SHORT',
      label: `Crowded Shorts (${rate.toFixed(4)}% · Short Squeeze Risk)`,
    };
  }
  return {
    symbol: sym,
    fundingRatePct: rate,
    nextFundingTime: entry?.nextFundingTime,
    status: 'NEUTRAL',
    label: `Balanced Funding (${rate >= 0 ? '+' : ''}${rate.toFixed(4)}%)`,
  };
}

/**
 * Evaluates all News, Macro Calendar, Fear & Greed, Security Block, Catalyst & Funding Skew rules
 * for a candidate signal and produces the exact Dashboard/Telegram summary line.
 */
export function evaluateNewsMacroGate(params: {
  symbol: string;
  direction: 'LONG' | 'SHORT';
  confidence?: number;
  fundingRatePct?: number;
  enforceMacroLock?: boolean;
  snapshot?: NewsSentinelSnapshot | null;
}): NewsMacroGateResult {
  const snap = params.snapshot !== undefined ? params.snapshot : getCachedNewsSentinelSnapshot();
  const baseCoin = params.symbol.toUpperCase().replace(/USDT$/i, '');
  const enforceMacroLock = params.enforceMacroLock ?? true;
  const warnings: string[] = [];

  const fngScore = snap?.fng?.score ?? null;
  const fngLabel = snap?.fng?.label || 'Neutral';
  const fngDisplayScore = fngScore !== null ? String(fngScore) : '50';

  const macroLockActive = Boolean(snap?.macroLockActive);
  const macroStatus = macroLockActive
    ? `NEWS LOCK (${snap?.macroLockEvent?.title || 'USD High-Impact'} @ ${snap?.macroLockEvent?.dhakaTime || formatDhakaMacroTime(snap?.macroLockEvent?.timestampMs || 0)})`
    : snap?.nextHighImpactEvent && snap.nextHighImpactEvent.timestampMs - Date.now() <= 3 * 60 * 60 * 1000 && snap.nextHighImpactEvent.timestampMs > Date.now()
    ? `Caution (${snap.nextHighImpactEvent.title} @ ${snap.nextHighImpactEvent.dhakaTime || formatDhakaMacroTime(snap.nextHighImpactEvent.timestampMs)})`
    : 'Clear';

  const securityItem = snap?.securityBlockedCoins?.[baseCoin];
  const catalystItem = snap?.bullishCatalystCoins?.[baseCoin];
  const fundingSkew = getLiveFundingSkew(params.symbol, params.fundingRatePct, snap);

  let coinNewsStatus = 'Neutral';
  let bullishCatalystTag: string | undefined;

  if (securityItem) {
    coinNewsStatus = `ALERT (${securityItem.matchedKeyword || 'Security Risk'})`;
  } else if (catalystItem) {
    bullishCatalystTag = `📰 Bullish Catalyst (${catalystItem.matchedKeyword || 'News'})`;
    coinNewsStatus = `Bullish Catalyst (${catalystItem.matchedKeyword || 'News'})`;
  } else if (snap) {
    const coinMentions = snap.allHeadlines.filter((h) => h.coins.includes(baseCoin));
    if (coinMentions.length > 0) {
      const top = coinMentions[0];
      if (top.tag === 'BEARISH') coinNewsStatus = 'Bearish Headline';
      else if (top.tag === 'BULLISH') coinNewsStatus = 'Bullish Headline';
      else coinNewsStatus = 'Active Coverage';
    }
  }

  let allowed = true;
  let blockedReason: string | undefined;

  // Rule 1: Automatic NEWS LOCK from 30m before to 30m after any USD High-Impact release
  if (enforceMacroLock && macroLockActive) {
    allowed = false;
    const evTitle = snap?.macroLockEvent?.title || 'USD High-Impact Event';
    const dhakaStr = snap?.macroLockEvent?.dhakaTime || '';
    blockedReason = `NEWS LOCK Active (±30m): ${evTitle} (${dhakaStr}) — new signals paused for macro volatility protection`;
  }

  // Rule 2: Emergency Security Block (Hack, Exploit, Delist, Outage, Insolvency -> immediately block LONG)
  const securityBlockActive = Boolean(securityItem && params.direction === 'LONG');
  if (allowed && securityBlockActive && securityItem) {
    allowed = false;
    blockedReason = `Emergency Security Block on ${baseCoin} (${securityItem.matchedKeyword}): LONG signals blocked — "${securityItem.title.slice(0, 90)}"`;
  }

  // Rule 3: Fear & Greed > 80 (Extreme Greed) warns and tightens filter on LONG entries
  if (fngScore !== null && fngScore > EXTREME_GREED_THRESHOLD && params.direction === 'LONG') {
    warnings.push(`Extreme Greed Warning (F&G ${fngScore} > 80): tightened LONG filter active`);
    if (allowed && typeof params.confidence === 'number' && params.confidence < 82) {
      allowed = false;
      blockedReason = `Extreme Greed Filter (F&G ${fngScore} > 80): LONG requires ≥82% confluence (got ${params.confidence}%)`;
    }
  }

  // Rule 4: Crowded Futures Funding Skew warning
  if (fundingSkew?.status === 'CROWDED_LONG' && params.direction === 'LONG') {
    warnings.push(fundingSkew.label);
  } else if (fundingSkew?.status === 'CROWDED_SHORT' && params.direction === 'SHORT') {
    warnings.push(fundingSkew.label);
  }

  const btcDominanceLabel = snap?.globalMarket
    ? `BTC.D ${snap.globalMarket.btcDominancePct.toFixed(1)}% (${snap.globalMarket.regime})`
    : undefined;

  const newsMacroLine = `F&G ${fngDisplayScore} (${fngLabel}) • Macro: ${macroStatus} • Coin News: ${coinNewsStatus}`;

  return {
    allowed,
    blockedReason,
    warnings,
    macroLockActive,
    securityBlockActive,
    bullishCatalystTag,
    fngScore,
    fngLabel,
    macroStatus,
    coinNewsStatus,
    fundingSkew,
    btcDominanceLabel,
    newsMacroLine,
  };
}
