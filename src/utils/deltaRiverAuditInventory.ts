/**
 * Complete DeltaRiver Official Native Feature Audit Inventory (Indicator-Free Edition)
 *
 * Audits the existing Asraful Crypto Signal Bot (ACSB) repository against
 * DeltaRiver User Manual v0.9.3.8, official platform docs (deltariver.pro), and
 * verified release notes across Sections 1–16.
 *
 * Note on Codebase Reality vs. Template Assumptions:
 *  - Repository is ACSB v11.0 (React 19 + Express + Vite + Supabase + Firebase + Python Quant)
 *    focused strictly on Crypto USDT Perpetuals, NOT the Windows C# DeltaRiver desktop binary.
 *  - Existing locked production scanner strategy runs Binance/Bybit/OKX/Bitget/KuCoin feeds
 *    with BOTH LONG & SHORT signals (LONG & SHORT in serverScannerWorker.ts / swift-function,
 *    +10.0% Net TP / -5.0% Net SL / 5x max leverage) and 7 Futures exchange execution adapters
 *    with Auto-Execution OFF by default. Preserved 100% untouched.
 */

export type AuditClassification =
  | 'A. ALREADY WORKING'
  | 'B. PARTIALLY IMPLEMENTED'
  | 'C. MISSING'
  | 'D. BROKEN'
  | 'E. UNSUPPORTED'
  | 'F. SUBSCRIPTION REQUIRED'
  | 'G. EXTERNAL DATA REQUIRED'
  | 'H. NOT APPLICABLE';

export interface DeltaRiverAuditEntry {
  id: string;
  sectionNumber: number;
  sectionTitle: string;
  itemNumber: string;
  featureName: string;
  docReference: string;
  baselineStatus: AuditClassification;
  status: AuditClassification;
  sourceLocation: string;
  dependencies: string;
  testResult: string;
  remainingWork: string;
}

const r = (
  sectionNumber: number,
  sectionTitle: string,
  itemNumber: string,
  featureName: string,
  docReference: string,
  baselineStatus: AuditClassification,
  status: AuditClassification,
  sourceLocation: string,
  dependencies: string,
  testResult: string,
  remainingWork: string
): DeltaRiverAuditEntry => ({
  id: `sec${sectionNumber}_${itemNumber}`,
  sectionNumber,
  sectionTitle,
  itemNumber,
  featureName,
  docReference,
  baselineStatus,
  status,
  sourceLocation,
  dependencies,
  testResult,
  remainingWork,
});

export const DELTARIVER_AUDIT_INVENTORY: DeltaRiverAuditEntry[] = [
  // =========================================================================
  // 1. OFFICIAL PLATFORM & MAIN INTERFACE
  // =========================================================================
  r(1, 'Official Platform & Main Interface', '1.1', 'Main Dashboard', 'Manual v0.9.3.8 Ch.1 Main Window', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'src/components/InstitutionalHomeDashboard.tsx', 'React 19 UI', 'Rendered & verified', 'None'),
  r(1, 'Official Platform & Main Interface', '1.2', 'User Profile', 'Manual v0.9.3.8 Account Profile', 'B. PARTIALLY IMPLEMENTED', 'B. PARTIALLY IMPLEMENTED', 'src/components/CloudAutomationSettingsCard.tsx', 'Firebase Auth (Google OAuth)', 'Auth readiness tested', 'Full profile editor optional via Firebase'),
  r(1, 'Official Platform & Main Interface', '1.3', 'User Account Management', 'deltariver.pro License & Account Portal', 'B. PARTIALLY IMPLEMENTED', 'F. SUBSCRIPTION REQUIRED', 'src/services/firebaseClient.ts', 'DeltaRiver Licensing Server + Firebase', 'Google session sign-in verified', 'DeltaRiver paid account server not present'),
  r(1, 'Official Platform & Main Interface', '1.4', 'Ticker List', 'Manual v0.9.3.8 Ticker Panel', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'src/components/HomeTradingViewTerminal.tsx, DeltaRiverWorkspace.tsx', '/api/market/discover', 'Live pairs loaded', 'None'),
  r(1, 'Official Platform & Main Interface', '1.5', 'Ticker Search', 'Manual v0.9.3.8 Ticker Filter', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'src/components/Top100MarketScannerPanel.tsx, DeltaRiverWorkspace.tsx', 'In-memory pair list', 'Search filtering verified', 'None'),
  r(1, 'Official Platform & Main Interface', '1.6', 'Custom Ticker Configuration', 'Manual v0.9.3.8 Custom Tickers', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'src/services/multiExchangeFeed.ts', 'localStorage (asraful_custom_usdt_pairs_v1)', 'Validates & blocks non-crypto bases', 'None'),
  r(1, 'Official Platform & Main Interface', '1.7', 'Open Ticker Tabs', 'Manual v0.9.3.8 Workspace Ticker Tabs', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/DeltaRiverWorkspace.tsx', 'Workspace state + localStorage', 'Multi-tab open/switch/close tested', 'None'),
  r(1, 'Official Platform & Main Interface', '1.8', 'Hotkey Center', 'Manual v0.9.3.8 Hotkeys & Controls', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/DeltaRiverSideTools.tsx, ClusterCanvasChart.tsx', 'Keyboard event listeners', 'Space/Backspace/Shift/Ctrl tested', 'None'),
  r(1, 'Official Platform & Main Interface', '1.9', 'Screenshot Journal', 'Manual v0.9.3.8 Screenshot Journal', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/DeltaRiverSideTools.tsx, ClusterCanvasChart.tsx', 'Canvas toDataURL + localStorage', 'PNG capture & persistence tested', 'None'),
  r(1, 'Official Platform & Main Interface', '1.10', 'Notification Center', 'Manual v0.9.3.8 Alert Log & Sound', 'B. PARTIALLY IMPLEMENTED', 'A. ALREADY WORKING', 'src/components/deltariver/DeltaRiverSideTools.tsx', 'Live orderflow events (local, zero TG auto-send)', 'Alert rule evaluation tested', 'None'),
  r(1, 'Official Platform & Main Interface', '1.11', 'Language Selection', 'Manual v0.9.3.8 Interface Language (EN/RU)', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, DeltaRiverWorkspace.tsx', 'Localization map (EN / RU / BN)', 'Runtime language switching verified', 'None'),
  r(1, 'Official Platform & Main Interface', '1.12', 'Help Center', 'Manual v0.9.3.8 Documentation & Hotkeys', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/DeltaRiverSideTools.tsx', 'Embedded v0.9.3.8 reference data', 'Modal navigation verified', 'None'),
  r(1, 'Official Platform & Main Interface', '1.13', 'Community Access', 'DeltaRiver.Mind Telegram & Community Hub', 'C. MISSING', 'B. PARTIALLY IMPLEMENTED', 'src/components/deltariver/DeltaRiverSideTools.tsx', 'Local Signal Composer + external Telegram channel link', 'Signal composer & JSON export tested', 'Official DeltaRiver.Mind server API unavailable'),
  r(1, 'Official Platform & Main Interface', '1.14', 'Always on Top', 'Manual v0.9.3.8 Desktop Window Topmost', 'C. MISSING', 'E. UNSUPPORTED', 'N/A (Browser Sandbox)', 'Win32 HWND topmost API', 'Audited', 'Desktop Electron/Win32 wrapper required'),
  r(1, 'Official Platform & Main Interface', '1.15', 'Show All Windows', 'Manual v0.9.3.8 Window Menu', 'C. MISSING', 'E. UNSUPPORTED', 'N/A (Browser Sandbox)', 'OS multi-window manager', 'Audited', 'Desktop shell required; web panes use MultiView'),
  r(1, 'Official Platform & Main Interface', '1.16', 'Cascade Windows', 'Manual v0.9.3.8 Window Arrangement', 'C. MISSING', 'E. UNSUPPORTED', 'N/A (Browser Sandbox)', 'OS MDI window cascade', 'Audited', 'Desktop shell required; grid layout in MultiView'),
  r(1, 'Official Platform & Main Interface', '1.17', 'Tile Windows', 'Manual v0.9.3.8 Tile Windows', 'C. MISSING', 'B. PARTIALLY IMPLEMENTED', 'src/components/deltariver/DeltaRiverWorkspace.tsx', 'MultiView 1x2 / 2x1 / 2x2 web grid', 'Web pane tiling verified', 'OS native multi-window tiling unsupported in browser'),
  r(1, 'Official Platform & Main Interface', '1.18', 'Workspace Management', 'Manual v0.9.3.8 Profiles & Workspaces', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, DeltaRiverSideTools.tsx', 'localStorage + JSON template import/export', 'Save/Load/Backup tested', 'None'),

  // =========================================================================
  // 2. CHART ENGINE & CLUSTER VISUALIZATION
  // =========================================================================
  r(2, 'Chart Engine & Cluster Visualization', '2.1', 'Cluster Chart Rendering', 'Manual v0.9.3.8 Footprint Clusters', 'B. PARTIALLY IMPLEMENTED', 'A. ALREADY WORKING', 'src/components/deltariver/ClusterCanvasChart.tsx, src/utils/deltaRiverEngine.ts', 'HTML5 Canvas + /api/market/orderflow + klines', 'Cluster bar rendering unit-tested', 'None'),
  r(2, 'Chart Engine & Cluster Visualization', '2.2', 'Cluster Display Modes', 'Manual v0.9.3.8 Cluster Modes', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, ClusterCanvasChart.tsx', '6 modes implemented', 'Mode cell formatting verified', 'None'),
  r(2, 'Chart Engine & Cluster Visualization', '2.3', 'Full Volume Display', 'Manual v0.9.3.8 Total Volume Cluster', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'ClusterMode = FULL_VOLUME', 'Unit-tested', 'None'),
  r(2, 'Chart Engine & Cluster Visualization', '2.4', 'Buy / Sell Volume Display', 'Manual v0.9.3.8 Bid x Ask Cluster', 'B. PARTIALLY IMPLEMENTED', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, OrderflowMatrixPanel.tsx', 'ClusterMode = BUY_SELL', 'Unit-tested', 'None'),
  r(2, 'Chart Engine & Cluster Visualization', '2.5', 'Delta Display', 'Manual v0.9.3.8 Delta Cluster', 'B. PARTIALLY IMPLEMENTED', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, OrderflowMatrixPanel.tsx', 'ClusterMode = DELTA', 'Unit-tested', 'None'),
  r(2, 'Chart Engine & Cluster Visualization', '2.6', 'Volume + Balance Display', 'Manual v0.9.3.8 Volume + Bid/Ask Ratio', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'ClusterMode = VOLUME_BALANCE', 'Unit-tested', 'None'),
  r(2, 'Chart Engine & Cluster Visualization', '2.7', 'Volume + Delta Display', 'Manual v0.9.3.8 Volume + Delta Split', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'ClusterMode = VOLUME_DELTA', 'Unit-tested', 'None'),
  r(2, 'Chart Engine & Cluster Visualization', '2.8', 'Buy / Sell Imbalance Visualization', 'Manual v0.9.3.8 Diagonal Imbalances', 'B. PARTIALLY IMPLEMENTED', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, ClusterCanvasChart.tsx', 'Configurable ratio (default 300%)', 'Diagonal bid/ask test passed', 'None'),
  r(2, 'Chart Engine & Cluster Visualization', '2.9', 'Stacked Imbalance (Cluster)', 'Manual v0.9.3.8 3+ Consecutive Imbalances', 'B. PARTIALLY IMPLEMENTED', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, ClusterCanvasChart.tsx', 'Minimum streak configurable', 'Stacked buy/sell zones rendered & tested', 'None'),
  r(2, 'Chart Engine & Cluster Visualization', '2.10', 'Maximum Delta in Candle', 'Manual v0.9.3.8 Max Positive/Negative Delta', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, ClusterCanvasChart.tsx', 'Per-candle cluster extrema', 'Max delta tracking tested', 'None'),
  r(2, 'Chart Engine & Cluster Visualization', '2.11', 'Maximum Volume in Bar', 'Manual v0.9.3.8 Bar POC Highlight', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, ClusterCanvasChart.tsx', 'Per-candle POC price level', 'Bar POC outline rendered & tested', 'None'),
  r(2, 'Chart Engine & Cluster Visualization', '2.12', 'Cluster Scaling', 'Manual v0.9.3.8 Tick Grouping / Step Scale', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'Dynamic tickSize * multiplier', 'Price bucketing tested', 'None'),
  r(2, 'Chart Engine & Cluster Visualization', '2.13', 'Cluster Multiplier', 'Manual v0.9.3.8 Cluster Multiplier', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, ClusterCanvasChart.tsx', 'Multiplier 1x–25x selector', 'Scaling tested', 'None'),
  r(2, 'Chart Engine & Cluster Visualization', '2.14', 'Cluster Color Configuration', 'Manual v0.9.3.8 Cluster Palette Settings', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, DeltaRiverSideTools.tsx', 'Custom buy/sell/POC/imbalance hex colors', 'Settings persistence verified', 'None'),
  r(2, 'Chart Engine & Cluster Visualization', '2.15', 'Cluster Background Configuration', 'Manual v0.9.3.8 Chart & Cell Background', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, ClusterCanvasChart.tsx', 'Canvas bg + cell fill gradient options', 'Settings persistence verified', 'None'),
  r(2, 'Chart Engine & Cluster Visualization', '2.16', 'Cluster Body / Shadow Display', 'Manual v0.9.3.8 Candle Body & Wicks beside Cluster', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/ClusterCanvasChart.tsx', 'Toggle showBodyAndWicks', 'Canvas draw verified', 'None'),
  r(2, 'Chart Engine & Cluster Visualization', '2.17', 'Cluster Number Scaling', 'Manual v0.9.3.8 Font & Value Compression', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, ClusterCanvasChart.tsx', 'Auto font sizing + volume divider', 'Unit-tested', 'None'),
  r(2, 'Chart Engine & Cluster Visualization', '2.18', 'Cluster Transparency', 'Manual v0.9.3.8 Cluster Alpha Slider', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, ClusterCanvasChart.tsx', '0.1–1.0 alpha applied on canvas fill', 'Settings persistence verified', 'None'),
  r(2, 'Chart Engine & Cluster Visualization', '2.19', 'Price and Volume Display Configuration', 'Manual v0.9.3.8 Axis & Format Options', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, ClusterCanvasChart.tsx', 'Price precision + volume format options', 'Formatters unit-tested', 'None'),
  r(2, 'Chart Engine & Cluster Visualization', '2.20', 'Custom Cluster Display Settings', 'Manual v0.9.3.8 Per-Symbol Cluster Profile', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'Ticker-specific config store', 'Persistence verified', 'None'),

  // =========================================================================
  // 3. VOLUME & ORDER-FLOW NATIVE TOOLS
  // =========================================================================
  r(3, 'Volume & Order-Flow Native Tools', '3.1', 'Volume by Time (Vertical)', 'Manual v0.9.3.8 Bottom Volume Histogram', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'HomeTradingViewTerminal.tsx, ClusterCanvasChart.tsx', 'Bar volume series (buy/sell split)', 'Rendered on Canvas', 'None'),
  r(3, 'Volume & Order-Flow Native Tools', '3.2', 'Volume by Price (Horizontal)', 'Manual v0.9.3.8 Right-Edge Horizontal Profile', 'B. PARTIALLY IMPLEMENTED', 'A. ALREADY WORKING', 'src/components/deltariver/ClusterCanvasChart.tsx', 'computeVolumeProfile()', 'Horizontal histogram bars rendered', 'None'),
  r(3, 'Volume & Order-Flow Native Tools', '3.3', 'Volume Profile', 'Manual v0.9.3.8 Session / Visible Volume Profile', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'orderflowFootprintEngine.ts, deltaRiverEngine.ts', '70% Value Area (VAH/POC/VAL)', 'Unit-tested', 'None'),
  r(3, 'Volume & Order-Flow Native Tools', '3.4', 'Local Range', 'Manual v0.9.3.8 User-Selected Bar Range', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/ClusterCanvasChart.tsx', 'Start/End bar range selector', 'Range slicing tested', 'None'),
  r(3, 'Volume & Order-Flow Native Tools', '3.5', 'Local Profile', 'Manual v0.9.3.8 Local Range Volume Profile', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, ClusterCanvasChart.tsx', 'computeVolumeProfile(localSlice)', 'Unit-tested', 'None'),
  r(3, 'Volume & Order-Flow Native Tools', '3.6', 'Cumulative Delta', 'Manual v0.9.3.8 Native CVD Stream', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'orderflowFootprintEngine.ts, deltaRiverEngine.ts', 'aggTrades + takerBuyVolume', 'Unit-tested', 'None'),
  r(3, 'Volume & Order-Flow Native Tools', '3.7', 'Cumulative Delta Histogram Display', 'Manual v0.9.3.8 CVD Subchart Histogram', 'B. PARTIALLY IMPLEMENTED', 'A. ALREADY WORKING', 'src/components/deltariver/ClusterCanvasChart.tsx', 'Canvas bottom delta/CVD pane', 'Canvas sub-pane rendered', 'None'),
  r(3, 'Volume & Order-Flow Native Tools', '3.8', 'Delta Filtering by Order Volume', 'Manual v0.9.3.8 Tick Size Filtered Delta', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'minOrderUsd / maxOrderUsd tick filter', 'Filtered delta unit-tested', 'None'),
  r(3, 'Volume & Order-Flow Native Tools', '3.9', 'Custom Volume Filter', 'Manual v0.9.3.8 Custom Volume Threshold', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, DeltaRiverSideTools.tsx', 'User-defined min/max USD filter', 'Filter matching tested', 'None'),
  r(3, 'Volume & Order-Flow Native Tools', '3.10', 'Volume Filtering Conditions', 'Manual v0.9.3.8 Buy/Sell/Total & >/< Rules', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'Condition evaluator (>=, <=, side)', 'Condition logic unit-tested', 'None'),
  r(3, 'Volume & Order-Flow Native Tools', '3.11', 'Buy / Sell Imbalance Filtering', 'Manual v0.9.3.8 Imbalance Ratio & Min Vol Filter', 'B. PARTIALLY IMPLEMENTED', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'Configurable ratio % + min cell USD', 'Unit-tested', 'None'),
  r(3, 'Volume & Order-Flow Native Tools', '3.12', 'Big Trades Display', 'Manual v0.9.3.8 Large Print Bubbles on Chart', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, ClusterCanvasChart.tsx', 'Real aggTrades >= bigTradeMinUsd', 'Circle markers drawn at trade price/time', 'None'),
  r(3, 'Volume & Order-Flow Native Tools', '3.13', 'Impulse Level / Imbalance FVG', 'Manual v0.9.3.8 Price Impulse + Imbalance Zone', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'src/utils/smcEngine.ts, deltaRiverEngine.ts', '3-candle displacement + cluster imbalance', 'Zone extraction tested', 'None'),
  r(3, 'Volume & Order-Flow Native Tools', '3.14', 'Stacked Imbalance', 'Manual v0.9.3.8 Stacked Support/Resistance', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'orderflowFootprintEngine.ts, deltaRiverEngine.ts', '3+ contiguous diagonal imbalance levels', 'Zone extraction & canvas ray tested', 'None'),
  r(3, 'Volume & Order-Flow Native Tools', '3.15', 'Volume and Price Divergence Analysis', 'Manual v0.9.3.8 Price vs Delta/Volume Divergence', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'orderflowFootprintEngine.ts, deltaRiverEngine.ts', 'New price extreme vs opposing CVD slope', 'Divergence detection unit-tested', 'None'),
  r(3, 'Volume & Order-Flow Native Tools', '3.16', 'Volume Data Filtering', 'Manual v0.9.3.8 Noise / Micro-Trade Exclusion', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'minTradeUsd noise filter', 'Unit-tested', 'None'),
  r(3, 'Volume & Order-Flow Native Tools', '3.17', 'Volume Divider Configuration', 'Manual v0.9.3.8 Volume Divisor (1/1K/10K/100K/1M)', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'volumeDivider option', 'Format unit-tested', 'None'),
  r(3, 'Volume & Order-Flow Native Tools', '3.18', 'Volume Decimal Precision Configuration', 'Manual v0.9.3.8 Decimal Digits', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'volumeDecimals (0–4)', 'Format unit-tested', 'None'),
  r(3, 'Volume & Order-Flow Native Tools', '3.19', 'Volume Calculation Auto Mode', 'Manual v0.9.3.8 Auto Scaling / Units', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'volumeAutoMode compact formatter', 'Unit-tested', 'None'),

  // =========================================================================
  // 4. VOLUME PROFILE & PRICE LEVEL TOOLS
  // =========================================================================
  r(4, 'Volume Profile & Price Level Tools', '4.1', 'Horizontal Volume Profile', 'Manual v0.9.3.8 Horizontal Histogram', 'B. PARTIALLY IMPLEMENTED', 'A. ALREADY WORKING', 'src/components/deltariver/ClusterCanvasChart.tsx', 'computeVolumeProfile()', 'Rendered on chart edge', 'None'),
  r(4, 'Volume Profile & Price Level Tools', '4.2', 'Auto Profile', 'Manual v0.9.3.8 Automatic Visible Range Profile', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, ClusterCanvasChart.tsx', 'Recomputes on visible pan/zoom slice', 'Unit-tested', 'None'),
  r(4, 'Volume Profile & Price Level Tools', '4.3', 'Local Profile', 'Manual v0.9.3.8 Local Selected Range Profile', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, ClusterCanvasChart.tsx', 'Bar start..end range selection', 'Unit-tested', 'None'),
  r(4, 'Volume Profile & Price Level Tools', '4.4', 'Point of Control (POC)', 'Manual v0.9.3.8 POC Line', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'orderflowFootprintEngine.ts, deltaRiverEngine.ts', 'Peak volume bin center price', 'Unit-tested', 'None'),
  r(4, 'Volume Profile & Price Level Tools', '4.5', 'Automatic POC Levels', 'Manual v0.9.3.8 Auto Session/Developing POC', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'Daily/Session POC calculation', 'Unit-tested', 'None'),
  r(4, 'Volume Profile & Price Level Tools', '4.6', 'Historical POC Levels', 'Manual v0.9.3.8 Prior Session Naked/Historical POCs', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, ClusterCanvasChart.tsx', 'Daily/Weekly closed candle ranges', 'Extended horizontal rays rendered', 'None'),
  r(4, 'Volume Profile & Price Level Tools', '4.7', 'POC D1 Period', 'Manual v0.9.3.8 Daily Period POC', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, DeltaRiverWorkspace.tsx', 'Real 1d klines from /api/market/klines', 'D1 POC levels verified', 'None'),
  r(4, 'Volume Profile & Price Level Tools', '4.8', 'POC W1 Period', 'Manual v0.9.3.8 Weekly Period POC', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, server.ts (/api/market/klines 1w)', 'Real 1w klines from Binance/Bybit/OKX', 'W1 POC levels verified', 'None'),
  r(4, 'Volume Profile & Price Level Tools', '4.9', 'Volume Concentration Display', 'Manual v0.9.3.8 HVN / LVN & 70% Value Area', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'orderflowFootprintEngine.ts, deltaRiverEngine.ts', 'VAH/VAL/LVN heat highlighting', 'Unit-tested', 'None'),
  r(4, 'Volume Profile & Price Level Tools', '4.10', 'Profile Scaling', 'Manual v0.9.3.8 Profile Width %', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, ClusterCanvasChart.tsx', 'profileWidthPct setting (10%–45%)', 'Canvas width scaling verified', 'None'),
  r(4, 'Volume Profile & Price Level Tools', '4.11', 'Profile Visibility Configuration', 'Manual v0.9.3.8 Show/Hide Profile Elements', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'Toggles for Auto/Local/VAH-VAL/D1/W1', 'Persisted in workspace settings', 'None'),
  r(4, 'Volume Profile & Price Level Tools', '4.12', 'Profile Historical Rendering', 'Manual v0.9.3.8 Past Session Profiles', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, ClusterCanvasChart.tsx', 'Per-day historical profile slices', 'Rendered across history bars', 'None'),
  r(4, 'Volume Profile & Price Level Tools', '4.13', 'Local Profile Common Candle Configuration', 'Manual v0.9.3.8 Shared Common-Candle Bounds', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'commonCandleCount (default 24 bars)', 'Unit-tested', 'None'),

  // =========================================================================
  // 5. DOM & MARKET DEPTH
  // =========================================================================
  r(5, 'DOM & Market Depth', '5.1', 'Depth of Market (DOM)', 'Manual v0.9.3.8 Active Order Book', 'B. PARTIALLY IMPLEMENTED', 'A. ALREADY WORKING', 'server.ts (/api/market/orderflow), DeltaRiverDomPanel.tsx', 'Live Binance/Bybit/OKX L2 depth + WS', 'DOM ladder renders real bid/ask rows', 'None'),
  r(5, 'DOM & Market Depth', '5.2', 'Bid Order Book', 'Manual v0.9.3.8 Bid Side Ladder', 'B. PARTIALLY IMPLEMENTED', 'A. ALREADY WORKING', 'src/components/deltariver/DeltaRiverDomPanel.tsx', 'Live depth.bids', 'Rendered with cumulative totals', 'None'),
  r(5, 'DOM & Market Depth', '5.3', 'Ask Order Book', 'Manual v0.9.3.8 Ask Side Ladder', 'B. PARTIALLY IMPLEMENTED', 'A. ALREADY WORKING', 'src/components/deltariver/DeltaRiverDomPanel.tsx', 'Live depth.asks', 'Rendered with cumulative totals', 'None'),
  r(5, 'DOM & Market Depth', '5.4', 'DOM Visualization', 'Manual v0.9.3.8 Visual Depth Bars', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/DeltaRiverDomPanel.tsx', 'Proportional Bid/Ask volume bars', 'Rendered', 'None'),
  r(5, 'DOM & Market Depth', '5.5', 'DOM Depth Configuration', 'Manual v0.9.3.8 Levels Depth Count (5–20)', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/DeltaRiverDomPanel.tsx', 'Configurable depth levels', 'Unit-tested', 'None'),
  r(5, 'DOM & Market Depth', '5.6', 'DOM Volume Filtering', 'Manual v0.9.3.8 Min Order Filter USD', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, DeltaRiverDomPanel.tsx', 'minLevelUsd filter', 'Unit-tested', 'None'),
  r(5, 'DOM & Market Depth', '5.7', 'Custom DOM Filters', 'Manual v0.9.3.8 Highlight Thresholds', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, DeltaRiverDomPanel.tsx', 'Custom min/wall threshold inputs', 'Unit-tested', 'None'),
  r(5, 'DOM & Market Depth', '5.8', 'Cumulative DOM Levels', 'Manual v0.9.3.8 Running Cumulative Bid/Ask', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, DeltaRiverDomPanel.tsx', 'computeDomSummary()', 'Unit-tested', 'None'),
  r(5, 'DOM & Market Depth', '5.9', 'Average Bid Order Calculation', 'Manual v0.9.3.8 Avg Bid Level Size', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'avgBidUsd calculation', 'Unit-tested', 'None'),
  r(5, 'DOM & Market Depth', '5.10', 'Average Ask Order Calculation', 'Manual v0.9.3.8 Avg Ask Level Size', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'avgAskUsd calculation', 'Unit-tested', 'None'),
  r(5, 'DOM & Market Depth', '5.11', 'Average Total Order Calculation', 'Manual v0.9.3.8 Avg Overall Order Size', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'avgTotalUsd calculation', 'Unit-tested', 'None'),
  r(5, 'DOM & Market Depth', '5.12', 'Large Limit Order Detection', 'Manual v0.9.3.8 Wall Ratio >= 2.5x Avg', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, DeltaRiverDomPanel.tsx', 'isWall flag + custom USD wall floor', 'Unit-tested', 'None'),
  r(5, 'DOM & Market Depth', '5.13', 'Order Wall Visualization', 'Manual v0.9.3.8 Highlighted Bid/Ask Walls', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/DeltaRiverDomPanel.tsx, ClusterCanvasChart.tsx', 'Plotted on DOM ladder & optional price ray', 'Rendered', 'None'),
  r(5, 'DOM & Market Depth', '5.14', 'Heatmap', 'Manual v0.9.3.8 Depth Heatmap Over Time', 'C. MISSING', 'B. PARTIALLY IMPLEMENTED', 'src/components/deltariver/DeltaRiverDomPanel.tsx', 'Live session depth snapshot recorder only', 'Renders real observed session snapshots', 'Pre-session historical depth unavailable without GOSHA server'),
  r(5, 'DOM & Market Depth', '5.15', 'Historical Limit Order Storage', 'Release Notes v0.9.3.8 Session Limit Storage', 'C. MISSING', 'B. PARTIALLY IMPLEMENTED', 'src/components/deltariver/DeltaRiverDomPanel.tsx', 'Session ring-buffer of live exchange snapshots', 'Clear/record buffer tested', 'Persistent server-side limit archive requires GOSHA/feed archive'),
  r(5, 'DOM & Market Depth', '5.16', 'Historical DOM Data (DeltaRiver Server Download)', 'Release Notes v0.9.3.8 GOSHA Historical DOM', 'C. MISSING', 'F. SUBSCRIPTION REQUIRED', 'DeltaRiverDomPanel.tsx (GOSHA Notice)', 'DeltaRiver GOSHA Paid Subscription + Server', 'Explicitly blocked & unfabricated', 'Requires official GOSHA paid server subscription'),
  r(5, 'DOM & Market Depth', '5.17', 'DOM History Clearing', 'Release Notes v0.9.3.8 Clear DOM Cache', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/DeltaRiverDomPanel.tsx', 'Clear session depth buffer button', 'Buffer cleared & reset to 0 snapshots', 'None'),
  r(5, 'DOM & Market Depth', '5.18', 'Order Book Centering', 'Manual v0.9.3.8 Recenter Spread View', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/DeltaRiverDomPanel.tsx', 'Recenter spread button & scrollIntoView', 'Handler wired', 'None'),
  r(5, 'DOM & Market Depth', '5.19', 'Order Book Synchronization', 'Manual v0.9.3.8 Sync DOM with Active Chart Symbol', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/DeltaRiverWorkspace.tsx', 'Synced to focused MultiView pane symbol', 'Cross-pane symbol switch verified', 'None'),
  r(5, 'DOM & Market Depth', '5.20', 'DOM Display Controls', 'Manual v0.9.3.8 DOM Layout & Filters UI', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/DeltaRiverDomPanel.tsx', 'Depth/Filter/Heatmap/Clear controls', 'Rendered & stateful', 'None'),

  // =========================================================================
  // 6. CHART NAVIGATION & MULTIVIEW
  // =========================================================================
  r(6, 'Chart Navigation & MultiView', '6.1', 'MultiView', 'Manual v0.9.3.8 MultiView Layouts', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/DeltaRiverWorkspace.tsx', '1x1 / 1x2 / 2x1 / 2x2 grid switcher', 'Layout transitions verified', 'None'),
  r(6, 'Chart Navigation & MultiView', '6.2', 'Multiple Chart Views', 'Manual v0.9.3.8 Concurrent Chart Panes', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/DeltaRiverWorkspace.tsx', 'Up to 4 independent or linked panes', 'Rendered', 'None'),
  r(6, 'Chart Navigation & MultiView', '6.3', 'Link Charts', 'Manual v0.9.3.8 Color-Group Chart Linking', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/DeltaRiverWorkspace.tsx', 'Link Group A / B / None toggle', 'Symbol & drawing sync verified', 'None'),
  r(6, 'Chart Navigation & MultiView', '6.4', 'Chart Synchronization', 'Manual v0.9.3.8 Crosshair Time Sync', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/ClusterCanvasChart.tsx', 'Shared crosshairTimestamp callback', 'Synced across linked panes', 'None'),
  r(6, 'Chart Navigation & MultiView', '6.5', 'Linked Timeframes', 'Manual v0.9.3.8 Timeframe Sync Toggle', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/DeltaRiverWorkspace.tsx', 'linkTimeframe toggle across linked panes', 'Verified', 'None'),
  r(6, 'Chart Navigation & MultiView', '6.6', 'Clusterless Mode', 'Manual v0.9.3.8 Candles Without Cluster Overlay', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'ClusterCanvasChart.tsx, HomeTradingViewTerminal.tsx', 'renderStyle = CLUSTERLESS', 'Canvas mode verified', 'None'),
  r(6, 'Chart Navigation & MultiView', '6.7', 'Candlestick Mode', 'Manual v0.9.3.8 Standard Candlestick Mode', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'ClusterCanvasChart.tsx, SlLiveCandlestickChart.tsx', 'renderStyle = CANDLESTICK', 'Rendered', 'None'),
  r(6, 'Chart Navigation & MultiView', '6.8', 'Bar Mode', 'Manual v0.9.3.8 OHLC Bar Chart Mode', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/ClusterCanvasChart.tsx', 'renderStyle = BAR (OHLC ticks)', 'Canvas draw path added', 'None'),
  r(6, 'Chart Navigation & MultiView', '6.9', 'Line Mode', 'Manual v0.9.3.8 Close Price Line Mode', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/ClusterCanvasChart.tsx', 'renderStyle = LINE', 'Canvas draw path added', 'None'),
  r(6, 'Chart Navigation & MultiView', '6.10', 'Auto Scroll', 'Manual v0.9.3.8 Auto Scroll to Latest Bar', 'B. PARTIALLY IMPLEMENTED', 'A. ALREADY WORKING', 'src/components/deltariver/ClusterCanvasChart.tsx', 'autoScroll toggle on pan state', 'Maintains right-edge lock on new ticks', 'None'),
  r(6, 'Chart Navigation & MultiView', '6.11', 'Scroll to Current Time', 'Manual v0.9.3.8 Jump to Latest Candle Button', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/ClusterCanvasChart.tsx', 'Scroll to Now action button', 'Resets right offset to 0', 'None'),
  r(6, 'Chart Navigation & MultiView', '6.12', 'Vertical Auto Scaling', 'Manual v0.9.3.8 Auto Y-Axis Fit', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'src/components/deltariver/ClusterCanvasChart.tsx', 'autoScaleY toggle', 'Y-axis recalculates from visible highs/lows', 'None'),
  r(6, 'Chart Navigation & MultiView', '6.13', 'Horizontal Zoom', 'Manual v0.9.3.8 Bar Width Zoom', 'B. PARTIALLY IMPLEMENTED', 'A. ALREADY WORKING', 'src/components/deltariver/ClusterCanvasChart.tsx', 'Wheel zoom + +/- bar width controls', 'Visible bar count scales smoothly', 'None'),
  r(6, 'Chart Navigation & MultiView', '6.14', 'Vertical Zoom', 'Manual v0.9.3.8 Price Axis Stretch/Compress', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/ClusterCanvasChart.tsx', 'Price axis drag + vertical zoom slider', 'Switches autoScaleY -> manual price scale', 'None'),
  r(6, 'Chart Navigation & MultiView', '6.15', 'Chart Multiplier', 'Manual v0.9.3.8 Tick Grouping Scale Multiplier', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/ClusterCanvasChart.tsx, deltaRiverEngine.ts', 'Cluster tick multiplier selector', 'Tested', 'None'),
  r(6, 'Chart Navigation & MultiView', '6.16', 'Date / Time Jump', 'Manual v0.9.3.8 Go To Date/Time', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/ClusterCanvasChart.tsx, server.ts (/api/market/klines)', 'DateTime picker + endTime fetch', 'Centers chart on selected timestamp', 'None'),
  r(6, 'Chart Navigation & MultiView', '6.17', 'Historical Tick Loading', 'Manual v0.9.3.8 Historical AggTrades Fetch', 'B. PARTIALLY IMPLEMENTED', 'A. ALREADY WORKING', 'server.ts (/api/market/orderflow), ClusterCanvasChart.tsx', 'Binance/Bybit/OKX aggTrades up to 1000/call', 'Tick loading & merge verified', 'Multi-month tick archive requires paid exchange dump / GOSHA'),
  r(6, 'Chart Navigation & MultiView', '6.18', 'Historical Data Navigation', 'Manual v0.9.3.8 Start/End Range Pan & Load', 'B. PARTIALLY IMPLEMENTED', 'A. ALREADY WORKING', 'server.ts (/api/market/klines startTime/endTime)', 'Real REST history range pagination', 'Historical candle loading verified', 'None'),
  r(6, 'Chart Navigation & MultiView', '6.19', 'Chart Context Menu', 'Manual v0.9.3.8 Right-Click Canvas Menu', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/ClusterCanvasChart.tsx', 'onContextMenu popup at cursor', 'Copy price, Add Level, Shadow Order, Screenshot wired', 'None'),
  r(6, 'Chart Navigation & MultiView', '6.20', 'News Panel Display', 'Manual v0.9.3.8 On-Chart News Strip Toggle', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'MacroNewsSentinelBar.tsx, DeltaRiverWorkspace.tsx', '/api/news/sentinel', 'Live events & F&G displayed', 'None'),
  r(6, 'Chart Navigation & MultiView', '6.21', 'Quote Source Indicator', 'Manual v0.9.3.8 Exchange Feed Label', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'ClusterCanvasChart.tsx, DeltaRiverWorkspace.tsx', 'Shows BINANCE / BYBIT / OKX active source', 'Rendered', 'None'),
  r(6, 'Chart Navigation & MultiView', '6.22', 'Chart Session Display', 'Manual v0.9.3.8 Asia / London / NY Sessions', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/ClusterCanvasChart.tsx', 'UTC session shading toggle', 'Canvas background bands drawn', 'None'),
  r(6, 'Chart Navigation & MultiView', '6.23', 'Time Labels', 'Manual v0.9.3.8 X-Axis Date/Time Ticks', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'src/components/deltariver/ClusterCanvasChart.tsx', 'UTC & BST time labels', 'Formatted & verified', 'None'),
  r(6, 'Chart Navigation & MultiView', '6.24', 'UTC Time Configuration', 'Manual v0.9.3.8 UTC vs Local Offset', 'B. PARTIALLY IMPLEMENTED', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, DeltaRiverWorkspace.tsx', 'timeDisplayMode: UTC | BST_GMT6 | LOCAL', 'Axis & header clock switch cleanly', 'None'),

  // =========================================================================
  // 7. GRAPHICAL EDITOR & DRAWING TOOLS
  // =========================================================================
  r(7, 'Graphical Editor & Drawing Tools', '7.1', 'Graphical Editor', 'Manual v0.9.3.8 Drawing Toolbar & Layer', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/ClusterCanvasChart.tsx', 'Canvas vector overlay + hit-testing', 'Interactive tools tested', 'None'),
  r(7, 'Graphical Editor & Drawing Tools', '7.2', 'Drawing Objects', 'Manual v0.9.3.8 Line / Trend / Rect / Text / Level', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, ClusterCanvasChart.tsx', 'Typed DrawingObject model', 'Serialization & draw verified', 'None'),
  r(7, 'Graphical Editor & Drawing Tools', '7.3', 'Text Objects', 'Manual v0.9.3.8 Chart Text Annotations', 'C. MISSING', 'A. ALREADY WORKING', 'ClusterCanvasChart.tsx', 'Click-to-place text note editor', 'Canvas text render verified', 'None'),
  r(7, 'Graphical Editor & Drawing Tools', '7.4', 'Horizontal Levels', 'Manual v0.9.3.8 Horizontal Ray / Support-Res', 'C. MISSING', 'A. ALREADY WORKING', 'ClusterCanvasChart.tsx', 'Double-click / toolbar Horizontal Level', 'Rendered across full chart & indent', 'None'),
  r(7, 'Graphical Editor & Drawing Tools', '7.5', 'Custom Price Levels', 'Manual v0.9.3.8 Named User Price Levels', 'C. MISSING', 'A. ALREADY WORKING', 'ClusterCanvasChart.tsx', 'Label + custom color/alpha/price input', 'Editable in Inspector bar', 'None'),
  r(7, 'Graphical Editor & Drawing Tools', '7.6', 'Object Selection', 'Manual v0.9.3.8 Hit-Testing & Selection Handles', 'C. MISSING', 'A. ALREADY WORKING', 'ClusterCanvasChart.tsx', 'Pointer hit-distance detection', 'Anchor handles drawn on selection', 'None'),
  r(7, 'Graphical Editor & Drawing Tools', '7.7', 'Object Deletion', 'Manual v0.9.3.8 Delete Selected / Clear All', 'C. MISSING', 'A. ALREADY WORKING', 'ClusterCanvasChart.tsx', 'Toolbar Delete + Backspace key', 'Verified', 'None'),
  r(7, 'Graphical Editor & Drawing Tools', '7.8', 'Object Editing', 'Manual v0.9.3.8 Modify Text, Price, Color, Style', 'C. MISSING', 'A. ALREADY WORKING', 'ClusterCanvasChart.tsx', 'Floating property inspector on select', 'Updates & syncs live', 'None'),
  r(7, 'Graphical Editor & Drawing Tools', '7.9', 'Object Resizing', 'Manual v0.9.3.8 Drag Endpoints P1 / P2', 'C. MISSING', 'A. ALREADY WORKING', 'ClusterCanvasChart.tsx', 'Pointer drag on anchor nodes', 'Coordinates update smoothly', 'None'),
  r(7, 'Graphical Editor & Drawing Tools', '7.10', 'Object Color Configuration', 'Manual v0.9.3.8 Per-Object Color Picker', 'C. MISSING', 'A. ALREADY WORKING', 'ClusterCanvasChart.tsx', 'Hex color picker in inspector', 'Saved to storage', 'None'),
  r(7, 'Graphical Editor & Drawing Tools', '7.11', 'Object Transparency', 'Manual v0.9.3.8 Per-Object Alpha Slider', 'C. MISSING', 'A. ALREADY WORKING', 'ClusterCanvasChart.tsx', '0.1–1.0 opacity applied on canvas', 'Saved to storage', 'None'),
  r(7, 'Graphical Editor & Drawing Tools', '7.12', 'Object Hotkeys', 'Manual v0.9.3.8 Graphical Editor Shortcuts', 'C. MISSING', 'A. ALREADY WORKING', 'ClusterCanvasChart.tsx', 'Scoped keyboard listener on chart focus', 'All 5 hotkeys active', 'None'),
  r(7, 'Graphical Editor & Drawing Tools', '7.13', 'Last Object Selection', 'Manual v0.9.3.8 Select Most Recent Object', 'C. MISSING', 'A. ALREADY WORKING', 'ClusterCanvasChart.tsx', 'Button + Key "L" / Tab cycling', 'Selects newest object reliably', 'None'),
  r(7, 'Graphical Editor & Drawing Tools', '7.14', 'Backspace Object Deletion', 'Manual v0.9.3.8 Backspace Removes Selected/Last', 'C. MISSING', 'A. ALREADY WORKING', 'ClusterCanvasChart.tsx', 'Backspace key handler (ignores text inputs)', 'Verified', 'None'),
  r(7, 'Graphical Editor & Drawing Tools', '7.15', 'Shift Vertical Resizing', 'Manual v0.9.3.8 Shift Locks Vertical Resize', 'C. MISSING', 'A. ALREADY WORKING', 'ClusterCanvasChart.tsx', 'e.shiftKey keeps time anchored & resizes price', 'Drag math verified', 'None'),
  r(7, 'Graphical Editor & Drawing Tools', '7.16', 'Ctrl Horizontal Resizing', 'Manual v0.9.3.8 Ctrl Locks Horizontal Resize', 'C. MISSING', 'A. ALREADY WORKING', 'ClusterCanvasChart.tsx', 'e.ctrlKey keeps price anchored & resizes time', 'Drag math verified', 'None'),
  r(7, 'Graphical Editor & Drawing Tools', '7.17', 'Space Key User-Level Creation', 'Manual v0.9.3.8 Space Places Level at Cursor', 'C. MISSING', 'A. ALREADY WORKING', 'ClusterCanvasChart.tsx', 'Space creates Horizontal Level at crosshair price', 'Handler tested', 'None'),
  r(7, 'Graphical Editor & Drawing Tools', '7.18', 'Drawing in Indicator Subcharts — EXCLUDE', 'Section 15 / 7.18 Explicit Exclusion', 'H. NOT APPLICABLE', 'H. NOT APPLICABLE', 'Excluded per spec', 'None', 'Verified absent', 'Explicitly excluded'),
  r(7, 'Graphical Editor & Drawing Tools', '7.19', 'Drawing in Chart Indent Area', 'Manual v0.9.3.8 Right-Side Indent Drawing', 'C. MISSING', 'A. ALREADY WORKING', 'ClusterCanvasChart.tsx', 'Right margin indent bars (future timestamps)', 'Allows anchors & levels in future indent area', 'None'),
  r(7, 'Graphical Editor & Drawing Tools', '7.20', 'Shared Drawing Objects', 'Manual v0.9.3.8 Share Drawings Across Charts', 'C. MISSING', 'A. ALREADY WORKING', 'DeltaRiverWorkspace.tsx', 'Symbol-keyed drawing map', 'Shared across linked panes', 'None'),
  r(7, 'Graphical Editor & Drawing Tools', '7.21', 'Drawing Object Synchronization', 'Manual v0.9.3.8 Live Multi-Pane Drawing Sync', 'C. MISSING', 'A. ALREADY WORKING', 'DeltaRiverWorkspace.tsx', 'React state + localStorage sync per symbol', 'Real-time updates verified', 'None'),
  r(7, 'Graphical Editor & Drawing Tools', '7.22', 'Graphical Editor Performance Optimization', 'Manual v0.9.3.8 60fps Canvas Render Loop', 'C. MISSING', 'A. ALREADY WORKING', 'ClusterCanvasChart.tsx', 'requestAnimationFrame + DPR crisp canvas', 'No DOM node bloat per object', 'None'),

  // =========================================================================
  // 8. TRADING PANEL & ORDER MANAGEMENT (STRICT SHADOW MODE)
  // =========================================================================
  r(8, 'Trading Panel & Order Management', '8.1', 'Buy / Sell Market Orders (Shadow Mode)', 'Manual v0.9.3.8 One-Click Market Execution', 'B. PARTIALLY IMPLEMENTED', 'A. ALREADY WORKING', 'DeltaRiverShadowTradingPanel.tsx, paperTradingEngine.ts', 'Shadow Mode ONLY (zero live exchange calls)', 'Shadow order open/close unit-tested', 'Live execution intentionally locked OFF'),
  r(8, 'Trading Panel & Order Management', '8.2', 'Order Volume Configuration', 'Manual v0.9.3.8 Volume / Contracts Input', 'B. PARTIALLY IMPLEMENTED', 'A. ALREADY WORKING', 'DeltaRiverShadowTradingPanel.tsx', 'Fixed USD / Lot or Risk-% mode', 'Tested', 'None'),
  r(8, 'Trading Panel & Order Management', '8.3', 'Fixed Lot Configuration', 'Manual v0.9.3.8 Fixed Size Input', 'C. MISSING', 'A. ALREADY WORKING', 'DeltaRiverShadowTradingPanel.tsx, deltaRiverEngine.ts', 'fixedLotQty setting', 'Tested', 'None'),
  r(8, 'Trading Panel & Order Management', '8.4', 'Risk Percentage-based Lot Calculation', 'Manual v0.9.3.8 % Balance Risk Sizing', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'calculateRiskBasedLot()', 'Unit-tested', 'None'),
  r(8, 'Trading Panel & Order Management', '8.5', 'Account Balance Display', 'Manual v0.9.3.8 Margin / Equity Header', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'DeltaRiverShadowTradingPanel.tsx', 'Shadow balance + unrealized PnL', 'Rendered', 'None'),
  r(8, 'Trading Panel & Order Management', '8.6', 'Balance Visibility Toggle', 'Manual v0.9.3.8 Privacy Hide Balance', 'C. MISSING', 'A. ALREADY WORKING', 'DeltaRiverShadowTradingPanel.tsx', 'Eye toggle masks $ values as ••••', 'Verified', 'None'),
  r(8, 'Trading Panel & Order Management', '8.7', 'Stop Loss Configuration', 'Manual v0.9.3.8 Pre-order SL Config', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'DeltaRiverShadowTradingPanel.tsx', 'SL ticks/pips or explicit price', 'Tested', 'None'),
  r(8, 'Trading Panel & Order Management', '8.8', 'Stop Loss at Broker Server', 'Manual v0.9.3.8 Server-Side SL Routing', 'B. PARTIALLY IMPLEMENTED', 'G. EXTERNAL DATA REQUIRED', 'serverExchangeAdapter.ts (disabled live)', 'Requires enabled live exchange API or MT broker', 'Audited — kept OFF by safety policy', 'Requires explicit user live API enablement'),
  r(8, 'Trading Panel & Order Management', '8.9', 'Stop Loss Distance in Pips / Ticks', 'Manual v0.9.3.8 Tick/Pip Offset SL', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, DeltaRiverShadowTradingPanel.tsx', 'Ticks * tickSize offset', 'Unit-tested', 'None'),
  r(8, 'Trading Panel & Order Management', '8.10', 'Stop Loss at Nearby Level', 'Manual v0.9.3.8 Snap SL to Nearby Swing/POC/Level', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, DeltaRiverShadowTradingPanel.tsx', 'Reads nearby candle extrema / user level / POC', 'Snap calculation tested', 'None'),
  r(8, 'Trading Panel & Order Management', '8.11', 'Break-even', 'Manual v0.9.3.8 Move SL to Entry (+Fee)', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'DeltaRiverShadowTradingPanel.tsx', 'One-click & auto BE trigger in Shadow Desk', 'Unit-tested', 'None'),
  r(8, 'Trading Panel & Order Management', '8.12', 'Trailing Stop', 'Manual v0.9.3.8 Dynamic Trailing SL', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, DeltaRiverShadowTradingPanel.tsx', 'Updates SL cleanly on favorable live price', 'Trailing step tested', 'None'),
  r(8, 'Trading Panel & Order Management', '8.13', 'Take Profit Configuration', 'Manual v0.9.3.8 Pre-order TP Config', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'DeltaRiverShadowTradingPanel.tsx', 'Ticks / R:R / explicit price', 'Tested', 'None'),
  r(8, 'Trading Panel & Order Management', '8.14', 'Take Profit Distance in Pips / Ticks', 'Manual v0.9.3.8 Tick/Pip Offset TP', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'Ticks * tickSize offset', 'Unit-tested', 'None'),
  r(8, 'Trading Panel & Order Management', '8.15', 'Risk / Reward-based Take Profit', 'Manual v0.9.3.8 R:R Multiplier TP', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'SL distance * rrRatio (e.g. 1:2, 1:3)', 'Unit-tested', 'None'),
  r(8, 'Trading Panel & Order Management', '8.16', 'Safe Take Profit', 'Manual v0.9.3.8 Conservative Pre-Wall/POC TP', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, DeltaRiverShadowTradingPanel.tsx', 'Trims TP safely 1–2 ticks ahead of opposing wall/POC', 'Unit-tested', 'None'),
  r(8, 'Trading Panel & Order Management', '8.17', 'Partial Order Closing', 'Manual v0.9.3.8 Close 25% / 50% / 75%', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, DeltaRiverShadowTradingPanel.tsx', 'partialCloseShadowOrder() updates qty & realized PnL', 'Unit-tested', 'None'),
  r(8, 'Trading Panel & Order Management', '8.18', 'Open Orders List', 'Manual v0.9.3.8 Active Positions Table', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'DeltaRiverShadowTradingPanel.tsx', 'Live shadow orders state', 'Rendered with live PnL', 'None'),
  r(8, 'Trading Panel & Order Management', '8.19', 'Real-time Order PnL', 'Manual v0.9.3.8 Live ROE% & $ PnL', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'DeltaRiverShadowTradingPanel.tsx', 'Updated from real live exchange ticker', 'Formula unit-tested', 'None'),
  r(8, 'Trading Panel & Order Management', '8.20', 'Order Modification', 'Manual v0.9.3.8 Modify Open SL/TP', 'C. MISSING', 'A. ALREADY WORKING', 'DeltaRiverShadowTradingPanel.tsx', 'Inline SL/TP price edit', 'Verified', 'None'),
  r(8, 'Trading Panel & Order Management', '8.21', 'Order Closing', 'Manual v0.9.3.8 Close Position', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'DeltaRiverShadowTradingPanel.tsx', 'Full manual close + auto SL/TP evaluation', 'Verified', 'None'),
  r(8, 'Trading Panel & Order Management', '8.22', 'Stop Loss Removal', 'Manual v0.9.3.8 Clear SL Button', 'C. MISSING', 'A. ALREADY WORKING', 'DeltaRiverShadowTradingPanel.tsx', 'Sets order.stopLoss = null', 'Verified', 'None'),
  r(8, 'Trading Panel & Order Management', '8.23', 'Take Profit Removal', 'Manual v0.9.3.8 Clear TP Button', 'C. MISSING', 'A. ALREADY WORKING', 'DeltaRiverShadowTradingPanel.tsx', 'Sets order.takeProfit = null', 'Verified', 'None'),
  r(8, 'Trading Panel & Order Management', '8.24', 'Closed Order Display on Chart', 'Manual v0.9.3.8 Entry->Exit Markers on Canvas', 'B. PARTIALLY IMPLEMENTED', 'A. ALREADY WORKING', 'ClusterCanvasChart.tsx', 'Dashed entry->exit line + PnL tag', 'Canvas overlay verified', 'None'),
  r(8, 'Trading Panel & Order Management', '8.25', 'Trade Opening Screenshot', 'Manual v0.9.3.8 Auto Snapshot on Open', 'C. MISSING', 'A. ALREADY WORKING', 'DeltaRiverWorkspace.tsx, ClusterCanvasChart.tsx', 'Captures PNG to Screenshot Journal on shadow open', 'Verified', 'None'),
  r(8, 'Trading Panel & Order Management', '8.26', 'Trade Closing Screenshot', 'Manual v0.9.3.8 Auto Snapshot on Close', 'C. MISSING', 'A. ALREADY WORKING', 'DeltaRiverWorkspace.tsx, ClusterCanvasChart.tsx', 'Captures PNG to Screenshot Journal on shadow close', 'Verified', 'None'),
  r(8, 'Trading Panel & Order Management', '8.27', 'Order Volume Display', 'Manual v0.9.3.8 Position Size Tag on Chart', 'C. MISSING', 'A. ALREADY WORKING', 'ClusterCanvasChart.tsx', 'Shows qty/USD & ROE on entry tag', 'Rendered', 'None'),
  r(8, 'Trading Panel & Order Management', '8.28', 'Order SL / TP Visualization', 'Manual v0.9.3.8 Entry / SL / TP Chart Lines', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'ClusterCanvasChart.tsx, SlLiveCandlestickChart.tsx', 'Color-coded Entry, SL, TP dashed rays', 'Rendered', 'None'),

  // =========================================================================
  // 9. MARKET DATA & EXCHANGE CONNECTIVITY
  // =========================================================================
  r(9, 'Market Data & Exchange Connectivity', '9.1', 'DeltaRiver Quote Servers', 'deltariver.pro Quote Feed Infrastructure', 'E. UNSUPPORTED', 'F. SUBSCRIPTION REQUIRED', 'N/A', 'Official DeltaRiver desktop auth & servers', 'Audited', 'External proprietary feed not accessible'),
  r(9, 'Market Data & Exchange Connectivity', '9.2', 'MetaTrader 4 Data Integration', 'Manual v0.9.3.8 MT4 Bridge EA', 'E. UNSUPPORTED', 'E. UNSUPPORTED', 'N/A', 'Local Windows MT4 terminal + MQL4 EA DLL', 'Audited', 'Desktop OS + MT4 required'),
  r(9, 'Market Data & Exchange Connectivity', '9.3', 'MetaTrader 5 Data Integration', 'Manual v0.9.3.8 MT5 Bridge EA', 'E. UNSUPPORTED', 'E. UNSUPPORTED', 'N/A', 'Local Windows MT5 terminal + MQL5 EA', 'Audited', 'Desktop OS + MT5 required'),
  r(9, 'Market Data & Exchange Connectivity', '9.4', 'Server + MT Mode', 'Manual v0.9.3.8 Dual Feed Mode', 'E. UNSUPPORTED', 'E. UNSUPPORTED', 'N/A', 'DeltaRiver Quote Server + MT4/5', 'Audited', 'Requires DeltaRiver servers + MT terminal'),
  r(9, 'Market Data & Exchange Connectivity', '9.5', 'Standard Ticker Connection', 'Manual v0.9.3.8 Default Symbols', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'src/services/multiExchangeFeed.ts, server.ts', 'Binance/Bybit/Bitget/OKX/KuCoin REST + WS', 'Live feed verified', 'None'),
  r(9, 'Market Data & Exchange Connectivity', '9.6', 'Custom Ticker Connection', 'Manual v0.9.3.8 Custom USDT Pair Validation', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'src/services/multiExchangeFeed.ts', 'Validates & probes live exchange endpoints', 'Verified', 'None'),
  r(9, 'Market Data & Exchange Connectivity', '9.7', 'CME Data Integration', 'Manual v0.9.3.8 CME Futures Rithmic/Feed', 'G. EXTERNAL DATA REQUIRED', 'G. EXTERNAL DATA REQUIRED', 'N/A', 'Paid CME exchange data vendor', 'Audited', 'Crypto stack has no CME feed'),
  r(9, 'Market Data & Exchange Connectivity', '9.8', 'Forex Market Data', 'Manual v0.9.3.8 FX Quote Stream', 'G. EXTERNAL DATA REQUIRED', 'H. NOT APPLICABLE', 'tradeMetrics.ts (TRADFI_AND_NON_CRYPTO_BASES)', 'FX/TradFi strictly blocked per crypto-only policy', 'Audited', 'Crypto-only platform requirement'),
  r(9, 'Market Data & Exchange Connectivity', '9.9', 'Cryptocurrency Market Data', 'Manual v0.9.3.8 Crypto Spot & Futures', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'server.ts, multiExchangeFeed.ts', 'Binance/Bybit/OKX/Bitget/KuCoin public feeds', 'Online & serving', 'None'),
  r(9, 'Market Data & Exchange Connectivity', '9.10', 'Bybit Data Connection', 'Manual v0.9.3.8 Bybit Connector', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'server.ts, serverExchangeAdapter.ts, multiExchangeFeed.ts', 'api.bybit.com V5 REST', 'Online & verified', 'None'),
  r(9, 'Market Data & Exchange Connectivity', '9.11', 'Binance Data Connection', 'Manual v0.9.3.8 Binance Connector', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'server.ts, orderflowFootprintEngine.ts', 'fapi.binance.com REST + WSS', 'Online & verified', 'None'),
  r(9, 'Market Data & Exchange Connectivity', '9.12', 'Quote Source Selection', 'Manual v0.9.3.8 Source Switcher', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'App.tsx, DeltaRiverWorkspace.tsx, server.ts', 'AUTO | BINANCE | BYBIT | BITGET', 'Switching verified', 'None'),
  r(9, 'Market Data & Exchange Connectivity', '9.13', 'Ticker Management', 'Manual v0.9.3.8 Add/Pin/Remove Tickers', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'multiExchangeFeed.ts, DeltaRiverWorkspace.tsx', 'Custom & Open Ticker Tabs', 'Verified', 'None'),
  r(9, 'Market Data & Exchange Connectivity', '9.14', 'Tick History Loading', 'Manual v0.9.3.8 Exchange AggTrade History', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'server.ts (/api/market/orderflow), orderflowFootprintEngine.ts', 'Up to 1000 real aggTrades + live WS', 'Verified', 'None'),
  r(9, 'Market Data & Exchange Connectivity', '9.15', 'Historical Data Loading from MT', 'Manual v0.9.3.8 MT4/5 History Sync', 'E. UNSUPPORTED', 'E. UNSUPPORTED', 'N/A', 'MT4/MT5 terminal', 'Audited', 'Not applicable to web crypto app'),
  r(9, 'Market Data & Exchange Connectivity', '9.16', 'Manual Start / End Date Selection', 'Manual v0.9.3.8 Historical Date Picker', 'C. MISSING', 'A. ALREADY WORKING', 'server.ts (/api/market/klines), ClusterCanvasChart.tsx', 'startTime / endTime query params', 'Range fetch wired', 'None'),
  r(9, 'Market Data & Exchange Connectivity', '9.17', 'Historical Data Synchronization', 'Manual v0.9.3.8 Multi-TF Sync Fetch', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'DeltaRiverWorkspace.tsx (active + 1D + 1W sync)', 'Parallel Promise.all kline loaders', 'Verified', 'None'),
  r(9, 'Market Data & Exchange Connectivity', '9.18', 'Connection Status Monitoring', 'Manual v0.9.3.8 Feed Health Monitor', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'server.ts (/api/system/live-health), multiExchangeFeed.ts', 'Live WS & REST heartbeat monitor', 'Verified', 'None'),
  r(9, 'Market Data & Exchange Connectivity', '9.19', 'Data Integrity Validation', 'Manual v0.9.3.8 NaN & Timestamp Checks', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'server.ts, deltaRiverEngine.ts', 'Finite number & chronological time checks', 'Unit-tested', 'None'),
  r(9, 'Market Data & Exchange Connectivity', '9.20', 'Missing Data Handling', 'Manual v0.9.3.8 Graceful Degraded Fallback', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'server.ts, orderflowFootprintEngine.ts, deltaRiverEngine.ts', 'Explicit HYBRID_OHLCV marker, zero fake DOM', 'Unit-tested', 'None'),

  // =========================================================================
  // 10. ALERTS & TELEGRAM INTEGRATION
  // =========================================================================
  r(10, 'Alerts & Telegram Integration', '10.1', 'Custom Notifications', 'Manual v0.9.3.8 Custom Orderflow Alerts', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/DeltaRiverSideTools.tsx, deltaRiverEngine.ts', 'In-app Alert Rule Engine (zero frontend Telegram)', 'Rule evaluation tested', 'None'),
  r(10, 'Alerts & Telegram Integration', '10.2', 'Volume Filter Notifications', 'Manual v0.9.3.8 Volume Spike Alert', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'VOLUME_SPIKE alert trigger', 'Unit-tested', 'None'),
  r(10, 'Alerts & Telegram Integration', '10.3', 'Big Trades Notifications', 'Manual v0.9.3.8 Big Print Alert', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'BIG_TRADE alert trigger', 'Unit-tested', 'None'),
  r(10, 'Alerts & Telegram Integration', '10.4', 'Impulse Level Notifications', 'Manual v0.9.3.8 Impulse FVG / Stacked Alert', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'IMPULSE_LEVEL alert trigger', 'Unit-tested', 'None'),
  r(10, 'Alerts & Telegram Integration', '10.5', 'Cumulative Delta Notifications', 'Manual v0.9.3.8 CVD Threshold Alert', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'CVD_THRESHOLD alert trigger', 'Unit-tested', 'None'),
  r(10, 'Alerts & Telegram Integration', '10.6', 'Price Information in Notifications', 'Manual v0.9.3.8 Alert Price Payload', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'swift-function/index.ts, deltaRiverEngine.ts', 'Formatted price included', 'Tested', 'None'),
  r(10, 'Alerts & Telegram Integration', '10.7', 'Buy / Sell Direction in Notifications', 'Manual v0.9.3.8 Alert Side Tag', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'swift-function/index.ts, deltaRiverEngine.ts', 'BUY/SELL direction formatted', 'Tested', 'None'),
  r(10, 'Alerts & Telegram Integration', '10.8', 'Signal Timeframe in Notifications', 'Manual v0.9.3.8 Alert Timeframe Tag', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'swift-function/index.ts, deltaRiverEngine.ts', 'Timeframe tag included', 'Tested', 'None'),
  r(10, 'Alerts & Telegram Integration', '10.9', 'Notification Schedule', 'Manual v0.9.3.8 Active Days Schedule', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'isWithinNotificationSchedule()', 'Unit-tested', 'None'),
  r(10, 'Alerts & Telegram Integration', '10.10', 'Notification Working Hours', 'Manual v0.9.3.8 Start/End Hour Window', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'startHour–endHour window check', 'Unit-tested', 'None'),
  r(10, 'Alerts & Telegram Integration', '10.11', 'Notification Timeframe Selection', 'Manual v0.9.3.8 Per-TF Rule Filter', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'allowedTimeframes filter', 'Unit-tested', 'None'),
  r(10, 'Alerts & Telegram Integration', '10.12', 'Mass Notification Management', 'Manual v0.9.3.8 Enable/Mute/Clear All Rules', 'C. MISSING', 'A. ALREADY WORKING', 'src/components/deltariver/DeltaRiverSideTools.tsx', 'Mute All / Enable All / Clear History', 'Verified', 'None'),
  r(10, 'Alerts & Telegram Integration', '10.13', 'Telegram Bot Connection', 'Manual v0.9.3.8 Bot Token & Chat Config', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'swift-function/index.ts, server.ts (/api/telegram/test)', 'Backend-owned Telegram delivery', 'Verified (410 guard on auto-send routes)', 'None'),
  r(10, 'Alerts & Telegram Integration', '10.14', 'One-click Telegram Connection', 'Manual v0.9.3.8 Quick Bot Verify', 'B. PARTIALLY IMPLEMENTED', 'B. PARTIALLY IMPLEMENTED', 'CloudAutomationSettingsCard.tsx, server.ts', 'POST /api/telegram/test manual test only', 'Verified', 'Auto-dispatch locked strictly to swift-function'),
  r(10, 'Alerts & Telegram Integration', '10.15', 'Telegram Screenshot Delivery', 'Manual v0.9.3.8 Send Chart PNG to Telegram', 'C. MISSING', 'B. PARTIALLY IMPLEMENTED', 'DeltaRiverSideTools.tsx (Download PNG + Copy Card)', 'Local PNG capture + manual copy (frontend auto-TG disabled)', 'Verified', 'Server-side chart rendering bot endpoint optional'),
  r(10, 'Alerts & Telegram Integration', '10.16', 'On-demand Chart Screenshot', 'Manual v0.9.3.8 Capture Current Chart PNG', 'C. MISSING', 'A. ALREADY WORKING', 'ClusterCanvasChart.tsx', 'Canvas toDataURL PNG download + Journal', 'Verified', 'None'),
  r(10, 'Alerts & Telegram Integration', '10.17', 'GOSHA Signal Screenshot Delivery', 'Release Notes GOSHA Telegram Photo Alerts', 'F. SUBSCRIPTION REQUIRED', 'F. SUBSCRIPTION REQUIRED', 'DeltaRiverSideTools.tsx (GOSHA Locked)', 'GOSHA Paid License + Server', 'Audited', 'Subscription-dependent module'),
  r(10, 'Alerts & Telegram Integration', '10.18', 'Notification History', 'Manual v0.9.3.8 Alert History Feed', 'B. PARTIALLY IMPLEMENTED', 'A. ALREADY WORKING', 'DeltaRiverSideTools.tsx, TelegramStatusPanel.tsx', 'Local ring buffer + backend signal history', 'Verified', 'None'),
  r(10, 'Alerts & Telegram Integration', '10.19', 'Notification Preferences', 'Manual v0.9.3.8 Audio / Browser / Schedule Prefs', 'B. PARTIALLY IMPLEMENTED', 'A. ALREADY WORKING', 'DeltaRiverSideTools.tsx, telegramNotifier.ts', 'Sound, Push, Working Hours persisted', 'Verified', 'None'),

  // =========================================================================
  // 11. SCREENSHOT JOURNAL & SIGNAL COMMUNITY
  // =========================================================================
  r(11, 'Screenshot Journal & Signal Community', '11.1', 'Chart Screenshot Creation', 'Manual v0.9.3.8 Snap Chart Image', 'C. MISSING', 'A. ALREADY WORKING', 'ClusterCanvasChart.tsx', 'HTML5 Canvas PNG export', 'Verified', 'None'),
  r(11, 'Screenshot Journal & Signal Community', '11.2', 'Screenshot Journal', 'Manual v0.9.3.8 Visual Trade Diary', 'C. MISSING', 'A. ALREADY WORKING', 'DeltaRiverSideTools.tsx', 'localStorage journal store', 'CRUD & filter verified', 'None'),
  r(11, 'Screenshot Journal & Signal Community', '11.3', 'Screenshot History', 'Manual v0.9.3.8 Timestamped Image Log', 'C. MISSING', 'A. ALREADY WORKING', 'DeltaRiverSideTools.tsx', 'Chronological snapshot list', 'Verified', 'None'),
  r(11, 'Screenshot Journal & Signal Community', '11.4', 'Screenshot Management', 'Manual v0.9.3.8 Download / Annotate / Delete', 'C. MISSING', 'A. ALREADY WORKING', 'DeltaRiverSideTools.tsx', 'Download PNG, filter, delete actions', 'Verified', 'None'),
  r(11, 'Screenshot Journal & Signal Community', '11.5', 'Signal Creation from Screenshot', 'Manual v0.9.3.8 Attach Trade Thesis to Snapshot', 'C. MISSING', 'A. ALREADY WORKING', 'DeltaRiverSideTools.tsx', 'Buy/Sell thesis + entry/SL/TP + description', 'Verified', 'None'),
  r(11, 'Screenshot Journal & Signal Community', '11.6', 'Buy Signal (Composer)', 'Manual v0.9.3.8 Screenshot Buy Idea', 'C. MISSING', 'A. ALREADY WORKING', 'DeltaRiverSideTools.tsx', 'Direction = BUY', 'Verified', 'None'),
  r(11, 'Screenshot Journal & Signal Community', '11.7', 'Sell Signal (Composer)', 'Manual v0.9.3.8 Screenshot Sell Idea', 'C. MISSING', 'A. ALREADY WORKING', 'DeltaRiverSideTools.tsx', 'Direction = SELL', 'Verified', 'None'),
  r(11, 'Screenshot Journal & Signal Community', '11.8', 'Signal Description', 'Manual v0.9.3.8 Notes & Setup Commentary', 'C. MISSING', 'A. ALREADY WORKING', 'DeltaRiverSideTools.tsx', 'Textarea stored with entry', 'Verified', 'None'),
  r(11, 'Screenshot Journal & Signal Community', '11.9', 'Signal Publishing (Local Feed / Export)', 'Manual v0.9.3.8 Publish Community Card', 'C. MISSING', 'B. PARTIALLY IMPLEMENTED', 'DeltaRiverSideTools.tsx', 'Publishes to local community feed & clipboard/JSON', 'Verified', 'Remote DeltaRiver.Mind server API unavailable'),
  r(11, 'Screenshot Journal & Signal Community', '11.10', 'Telegram Signal Publishing', 'Manual v0.9.3.8 Share Card to Telegram', 'B. PARTIALLY IMPLEMENTED', 'B. PARTIALLY IMPLEMENTED', 'DeltaRiverSideTools.tsx', 'Formats official card text for manual paste (no auto-send)', 'Verified', 'Automated TG strictly restricted to swift-function'),
  r(11, 'Screenshot Journal & Signal Community', '11.11', 'DeltaRiver.Mind Community Integration', 'deltariver.pro Community Portal', 'E. UNSUPPORTED', 'G. EXTERNAL DATA REQUIRED', 'DeltaRiverSideTools.tsx', 'External Telegram / DeltaRiver.Mind platform', 'Audited', 'No public API exposed by DeltaRiver.Mind'),
  r(11, 'Screenshot Journal & Signal Community', '11.12', 'Signal Discussion', 'DeltaRiver.Mind Signal Comments', 'C. MISSING', 'B. PARTIALLY IMPLEMENTED', 'DeltaRiverSideTools.tsx', 'Local self-review comments on published ideas', 'Verified', 'Global server threads require DeltaRiver.Mind API'),
  r(11, 'Screenshot Journal & Signal Community', '11.13', 'Author Ranking', 'DeltaRiver.Mind Author Leaderboard', 'E. UNSUPPORTED', 'G. EXTERNAL DATA REQUIRED', 'N/A', 'External community backend', 'Audited', 'No fabricated mock leaderboard users'),
  r(11, 'Screenshot Journal & Signal Community', '11.14', 'Weekly Author Ranking', 'DeltaRiver.Mind Weekly Standings', 'E. UNSUPPORTED', 'G. EXTERNAL DATA REQUIRED', 'N/A', 'External community backend', 'Audited', 'No fabricated mock leaderboard users'),
  r(11, 'Screenshot Journal & Signal Community', '11.15', 'Monthly Author Ranking', 'DeltaRiver.Mind Monthly Standings', 'E. UNSUPPORTED', 'G. EXTERNAL DATA REQUIRED', 'N/A', 'External community backend', 'Audited', 'No fabricated mock leaderboard users'),
  r(11, 'Screenshot Journal & Signal Community', '11.16', 'Author Achievements', 'DeltaRiver.Mind Community Badges', 'E. UNSUPPORTED', 'G. EXTERNAL DATA REQUIRED', 'N/A', 'External community backend', 'Audited', 'No fabricated mock badges'),

  // =========================================================================
  // 12. SETTINGS & CONFIGURATION
  // =========================================================================
  r(12, 'Settings & Configuration', '12.1', 'General Options', 'Manual v0.9.3.8 Workspace General Prefs', 'B. PARTIALLY IMPLEMENTED', 'A. ALREADY WORKING', 'DeltaRiverSideTools.tsx, deltaRiverEngine.ts', 'Timezone, Language, Theme', 'Persisted', 'None'),
  r(12, 'Settings & Configuration', '12.2', 'Cluster Options', 'Manual v0.9.3.8 Cluster Display Config', 'C. MISSING', 'A. ALREADY WORKING', 'DeltaRiverSideTools.tsx, deltaRiverEngine.ts', 'Mode, Multiplier, Colors, Alpha', 'Unit-tested', 'None'),
  r(12, 'Settings & Configuration', '12.3', 'Volume Display Options', 'Manual v0.9.3.8 Volume & Profile Config', 'C. MISSING', 'A. ALREADY WORKING', 'DeltaRiverSideTools.tsx, deltaRiverEngine.ts', 'Divider, Precision, Auto Mode, Profile Visibility', 'Unit-tested', 'None'),
  r(12, 'Settings & Configuration', '12.4', 'DOM Options', 'Manual v0.9.3.8 DOM Ladder Settings', 'C. MISSING', 'A. ALREADY WORKING', 'DeltaRiverDomPanel.tsx, deltaRiverEngine.ts', 'Depth, Min Vol, Wall Ratio, Heatmap', 'Verified', 'None'),
  r(12, 'Settings & Configuration', '12.5', 'Notification Options', 'Manual v0.9.3.8 Alert Schedule & Filters', 'B. PARTIALLY IMPLEMENTED', 'A. ALREADY WORKING', 'DeltaRiverSideTools.tsx', 'Hours, Days, Timeframes, Thresholds', 'Verified', 'None'),
  r(12, 'Settings & Configuration', '12.6', 'Save Configuration', 'Manual v0.9.3.8 Persist Current Config', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'saveDeltaRiverConfig()', 'Verified', 'None'),
  r(12, 'Settings & Configuration', '12.7', 'Load Configuration', 'Manual v0.9.3.8 Restore Saved Config', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'loadDeltaRiverConfig()', 'Verified', 'None'),
  r(12, 'Settings & Configuration', '12.8', 'Export Settings Template', 'Manual v0.9.3.8 Export .json Template', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, DeltaRiverSideTools.tsx', 'Downloads JSON with schema validation', 'Round-trip unit-tested', 'None'),
  r(12, 'Settings & Configuration', '12.9', 'Import Settings Template', 'Manual v0.9.3.8 Import .json Template', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, DeltaRiverSideTools.tsx', 'Validates & applies JSON template', 'Round-trip unit-tested', 'None'),
  r(12, 'Settings & Configuration', '12.10', 'Template Author Information', 'Manual v0.9.3.8 Author Name & Notes', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'authorName, authorBio embedded in template', 'Unit-tested', 'None'),
  r(12, 'Settings & Configuration', '12.11', 'Template Author Links', 'Manual v0.9.3.8 Telegram / URL Metadata', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'authorLinks[] embedded safely (https/t.me validated)', 'Unit-tested', 'None'),
  r(12, 'Settings & Configuration', '12.12', 'Existing Template Management', 'Manual v0.9.3.8 Named Saved Templates List', 'C. MISSING', 'A. ALREADY WORKING', 'DeltaRiverSideTools.tsx', 'Save / Apply / Delete / Export presets', 'Verified', 'None'),
  r(12, 'Settings & Configuration', '12.13', 'User Preferences', 'Manual v0.9.3.8 UI Preferences', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'Persisted locally', 'Verified', 'None'),
  r(12, 'Settings & Configuration', '12.14', 'Hotkey Configuration', 'Manual v0.9.3.8 Custom Key Bindings', 'C. MISSING', 'A. ALREADY WORKING', 'DeltaRiverSideTools.tsx, deltaRiverEngine.ts', 'Editable keymap (level, delete, screenshot)', 'Verified', 'None'),
  r(12, 'Settings & Configuration', '12.15', 'Chart Layout Configuration', 'Manual v0.9.3.8 MultiView Layout Config', 'C. MISSING', 'A. ALREADY WORKING', 'DeltaRiverWorkspace.tsx', 'Layout mode + open ticker tabs persisted', 'Verified', 'None'),
  r(12, 'Settings & Configuration', '12.16', 'Ticker-specific Settings', 'Manual v0.9.3.8 Per-Symbol Cluster & Filter Prefs', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'tickerOverrides[symbol]', 'Unit-tested', 'None'),
  r(12, 'Settings & Configuration', '12.17', 'Volume Divider Settings', 'Manual v0.9.3.8 Divider Prefs', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', '1 | 1000 | 10000 | 100000 | 1000000', 'Unit-tested', 'None'),
  r(12, 'Settings & Configuration', '12.18', 'Decimal Precision Settings', 'Manual v0.9.3.8 Precision Prefs', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'volumeDecimals (0–4)', 'Unit-tested', 'None'),
  r(12, 'Settings & Configuration', '12.19', 'Transparency Settings', 'Manual v0.9.3.8 Cluster/Drawing Alpha Prefs', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts', 'clusterAlpha, drawingAlpha', 'Verified', 'None'),
  r(12, 'Settings & Configuration', '12.20', 'Configuration Backup', 'Manual v0.9.3.8 Full Workspace Backup JSON', 'C. MISSING', 'A. ALREADY WORKING', 'src/utils/deltaRiverEngine.ts, DeltaRiverSideTools.tsx', 'Exports full config + templates + drawings + rules', 'Verified', 'None'),

  // =========================================================================
  // 13. ECONOMIC CALENDAR & FUNDAMENTAL INFORMATION
  // =========================================================================
  r(13, 'Economic Calendar & Fundamental Information', '13.1', 'Configurable Economic Calendar', 'Manual v0.9.3.8 Impact & Currency Filter', 'B. PARTIALLY IMPLEMENTED', 'A. ALREADY WORKING', 'freeNewsEngine.ts, DeltaRiverSideTools.tsx', '/api/news/sentinel + impact/currency filters', 'Verified', 'None'),
  r(13, 'Economic Calendar & Fundamental Information', '13.2', 'Economic Event Display', 'Manual v0.9.3.8 Upcoming Event Countdown & Lock', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'MacroNewsSentinelBar.tsx, DeltaRiverSideTools.tsx', 'Live ForexFactory JSON feed via server proxy', 'Verified', 'None'),
  r(13, 'Economic Calendar & Fundamental Information', '13.3', 'Fundamental News Information', 'Manual v0.9.3.8 Live News Headlines', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'freeNewsEngine.ts, MacroNewsSentinelBar.tsx', 'CryptoCompare + Alternative.me + CoinLore', 'Verified', 'None'),
  r(13, 'Economic Calendar & Fundamental Information', '13.4', 'Major Currency Options Levels', 'Manual v0.9.3.8 FX CME Options Levels', 'G. EXTERNAL DATA REQUIRED', 'G. EXTERNAL DATA REQUIRED', 'derivativesIntelligence.ts (Crypto Options Max Pain)', 'CME FX Options Bulletin Feed', 'Crypto options live; FX CME external', 'Requires external CME FX options feed'),
  r(13, 'Economic Calendar & Fundamental Information', '13.5', 'Important Price Level Information', 'Manual v0.9.3.8 Key Liquidity/POC/Impulse Levels', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'deltaRiverEngine.ts, ClusterCanvasChart.tsx', 'D1/W1 POC, VAH/VAL, Stacked Imbalances', 'Verified', 'None'),
  r(13, 'Economic Calendar & Fundamental Information', '13.6', 'Market News Panel', 'Manual v0.9.3.8 Integrated News Feed Panel', 'A. ALREADY WORKING', 'A. ALREADY WORKING', 'MacroNewsSentinelBar.tsx, DeltaRiverSideTools.tsx', 'Server proxy /api/news/sentinel', 'Verified', 'None'),
  r(13, 'Economic Calendar & Fundamental Information', '13.7', 'News Display Configuration', 'Manual v0.9.3.8 Calendar & News Toggles', 'B. PARTIALLY IMPLEMENTED', 'A. ALREADY WORKING', 'DeltaRiverSideTools.tsx', 'Impact filter + News Strip toggle', 'Verified', 'None'),

  // =========================================================================
  // 14. GOSHA — OPTIONAL PAID FUNCTIONAL MODULE (SEPARATE AUDIT)
  // =========================================================================
  r(14, 'GOSHA — Optional Paid Module (Separate)', '14.1', 'GOSHA Signal Analysis', 'Release Notes GOSHA Block', 'F. SUBSCRIPTION REQUIRED', 'F. SUBSCRIPTION REQUIRED', 'DeltaRiverSideTools.tsx (Locked Audit Card)', 'Paid DeltaRiver GOSHA Subscription', 'Confirmed locked & isolated', 'Do not include in free native set'),
  r(14, 'GOSHA — Optional Paid Module (Separate)', '14.2', 'Quote and Volume Analysis (GOSHA)', 'Release Notes GOSHA Engine', 'F. SUBSCRIPTION REQUIRED', 'F. SUBSCRIPTION REQUIRED', 'Excluded by licensing', 'Paid DeltaRiver GOSHA Server', 'Audited', 'Subscription-dependent'),
  r(14, 'GOSHA — Optional Paid Module (Separate)', '14.3', 'Flexible Signal Configuration (GOSHA)', 'Release Notes GOSHA Params', 'F. SUBSCRIPTION REQUIRED', 'F. SUBSCRIPTION REQUIRED', 'Excluded by licensing', 'Paid DeltaRiver GOSHA License', 'Audited', 'Subscription-dependent'),
  r(14, 'GOSHA — Optional Paid Module (Separate)', '14.4', 'More Than 16 Signal Parameters', 'Release Notes GOSHA 16+ Parameters', 'F. SUBSCRIPTION REQUIRED', 'F. SUBSCRIPTION REQUIRED', 'Excluded by licensing', 'Paid DeltaRiver GOSHA License', 'Audited', 'Subscription-dependent'),
  r(14, 'GOSHA — Optional Paid Module (Separate)', '14.5', 'GOSHA Signal Level Display', 'Release Notes GOSHA Levels', 'F. SUBSCRIPTION REQUIRED', 'F. SUBSCRIPTION REQUIRED', 'Excluded by licensing', 'Paid DeltaRiver GOSHA License', 'Audited', 'Subscription-dependent'),
  r(14, 'GOSHA — Optional Paid Module (Separate)', '14.6', 'GOSHA Signal History Calculation', 'Release Notes GOSHA History', 'F. SUBSCRIPTION REQUIRED', 'F. SUBSCRIPTION REQUIRED', 'Excluded by licensing', 'Paid DeltaRiver GOSHA License', 'Audited', 'Subscription-dependent'),
  r(14, 'GOSHA — Optional Paid Module (Separate)', '14.7', 'GOSHA Minimum Signal Calculation Depth', 'Release Notes GOSHA Depth Config', 'F. SUBSCRIPTION REQUIRED', 'F. SUBSCRIPTION REQUIRED', 'Excluded by licensing', 'Paid DeltaRiver GOSHA License', 'Audited', 'Subscription-dependent'),
  r(14, 'GOSHA — Optional Paid Module (Separate)', '14.8', 'GOSHA Buy / Sell Signal Configuration', 'Release Notes GOSHA Direction Rules', 'F. SUBSCRIPTION REQUIRED', 'F. SUBSCRIPTION REQUIRED', 'Excluded by licensing', 'Paid DeltaRiver GOSHA License', 'Audited', 'Subscription-dependent'),
  r(14, 'GOSHA — Optional Paid Module (Separate)', '14.9', 'GOSHA Signal Retest Recognition', 'Release Notes GOSHA Retest Logic', 'F. SUBSCRIPTION REQUIRED', 'F. SUBSCRIPTION REQUIRED', 'Excluded by licensing', 'Paid DeltaRiver GOSHA License', 'Audited', 'Subscription-dependent'),
  r(14, 'GOSHA — Optional Paid Module (Separate)', '14.10', 'GOSHA Notifications', 'Release Notes GOSHA Alerts', 'F. SUBSCRIPTION REQUIRED', 'F. SUBSCRIPTION REQUIRED', 'Excluded by licensing', 'Paid DeltaRiver GOSHA License', 'Audited', 'Subscription-dependent'),
  r(14, 'GOSHA — Optional Paid Module (Separate)', '14.11', 'GOSHA Telegram Signal Screenshots', 'Release Notes GOSHA Telegram Integration', 'F. SUBSCRIPTION REQUIRED', 'F. SUBSCRIPTION REQUIRED', 'Excluded by licensing', 'Paid DeltaRiver GOSHA Server', 'Audited', 'Subscription-dependent'),
  r(14, 'GOSHA — Optional Paid Module (Separate)', '14.12', 'GOSHA Historical DOM Server Data', 'Release Notes v0.9.3.8 Historical DOM', 'F. SUBSCRIPTION REQUIRED', 'F. SUBSCRIPTION REQUIRED', 'DeltaRiverDomPanel.tsx (Notice Only)', 'Paid DeltaRiver GOSHA Server', 'Confirmed unfabricated', 'Subscription-dependent'),
  r(14, 'GOSHA — Optional Paid Module (Separate)', '14.13', 'GOSHA Community Access', 'Release Notes GOSHA Private Channel', 'F. SUBSCRIPTION REQUIRED', 'F. SUBSCRIPTION REQUIRED', 'Excluded by licensing', 'Paid DeltaRiver GOSHA Membership', 'Audited', 'Subscription-dependent'),
  r(14, 'GOSHA — Optional Paid Module (Separate)', '14.14', 'Optional Forex Auto-trading Integration', 'Release Notes GOSHA MT4/5 Bridge', 'F. SUBSCRIPTION REQUIRED', 'E. UNSUPPORTED', 'Excluded (Locked Shadow + Crypto Only)', 'Paid GOSHA + MT4/MT5 Terminal', 'Audited', 'Excluded for safety & architecture'),
];

export interface AuditSummaryStats {
  total: number;
  byStatus: Record<AuditClassification, number>;
  baselineCounts: Record<AuditClassification, number>;
}

export function computeAuditSummary(entries: readonly DeltaRiverAuditEntry[] = DELTARIVER_AUDIT_INVENTORY): AuditSummaryStats {
  const zeroMap = (): Record<AuditClassification, number> => ({
    'A. ALREADY WORKING': 0,
    'B. PARTIALLY IMPLEMENTED': 0,
    'C. MISSING': 0,
    'D. BROKEN': 0,
    'E. UNSUPPORTED': 0,
    'F. SUBSCRIPTION REQUIRED': 0,
    'G. EXTERNAL DATA REQUIRED': 0,
    'H. NOT APPLICABLE': 0,
  });
  const byStatus = zeroMap();
  const baselineCounts = zeroMap();
  for (const item of entries) {
    byStatus[item.status] += 1;
    baselineCounts[item.baselineStatus] += 1;
  }
  return { total: entries.length, byStatus, baselineCounts };
}
