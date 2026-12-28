import React, { useState, useMemo } from 'react';
import {
  X,
  Search,
  Target,
  Activity,
  BarChart3,
  Layers,
  Cpu,
  ShieldCheck,
  ShieldAlert,
  Zap,
  Flame,
  PieChart,
  Award,
  Compass,
  Newspaper,
  Clock,
  Settings,
  Send,
  ChevronRight,
  TrendingUp,
  Sparkles,
  Sliders,
  DollarSign,
  Radio,
  ExternalLink,
} from 'lucide-react';

export interface SidebarMenuDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  activeTab: string;
  onSelectTab: (tab: string) => void;
  autoScanEnabled: boolean;
  onToggleAutoScan: () => void;
  nextBatchInSec: number;
  isBatchScanning: boolean;
  signalCount: number;
  onOpenCornixSettings: () => void;
  onOpenTelegramSettings: () => void;
}

interface MenuItemDef {
  id: string;
  label: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string;
  badgeColor?: string;
  isAction?: boolean;
  action?: () => void;
}

interface MenuSectionDef {
  title: string;
  items: MenuItemDef[];
}

export const SidebarMenuDrawer: React.FC<SidebarMenuDrawerProps> = ({
  isOpen,
  onClose,
  activeTab,
  onSelectTab,
  autoScanEnabled,
  onToggleAutoScan,
  nextBatchInSec,
  isBatchScanning,
  signalCount,
  onOpenCornixSettings,
  onOpenTelegramSettings,
}) => {
  const [searchQuery, setSearchQuery] = useState('');

  const sections: MenuSectionDef[] = useMemo(
    () => [
      {
        title: 'CORE SIGNALS & SETUPS',
        items: [
          {
            id: 'dashboard',
            label: 'Live Signals & Top 20 Setups',
            desc: 'Top 20 near-miss market setups & verified VIP signal cards',
            icon: Target,
            badge: `${signalCount} Active`,
            badgeColor: 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30',
          },
          {
            id: 'signal-center',
            label: 'Signal Center & Archive',
            desc: 'Complete persistent records, outcome audit & export tools',
            icon: Target,
            badge: 'History',
            badgeColor: 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30',
          },
        ],
      },
      {
        title: 'INSTITUTIONAL ANALYSIS & CHARTS',
        items: [
          {
            id: 'pro-suite',
            label: 'Bookmap · CoinGlass · GOSHA Suite',
            desc: 'Liquidity Heatmap, Liquidation 5x–100x, Funding Matrix, Hyperliquid, Deribit & 18-Param GOSHA Signals',
            icon: Flame,
            badge: 'PRO ALL',
            badgeColor: 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30',
          },
          {
            id: 'deltariver',
            label: 'DeltaRiver Order-Flow Suite',
            desc: 'Footprint Clusters, Volume Profile, DOM Heatmap & Shadow Desk',
            icon: Layers,
            badge: 'NATIVE',
            badgeColor: 'bg-sky-500/20 text-sky-300 border border-sky-500/30',
          },
          {
            id: 'orderflow-matrix',
            label: 'Orderflow, Delta River & Footprint',
            desc: 'Net Delta, CVD Divergence, Stacked Imbalances & Trapped Traders',
            icon: Radio,
            badge: 'PRO',
            badgeColor: 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30',
          },
          {
            id: 'technical-confluence',
            label: 'Technical Confluence Matrix',
            desc: '18-Module quantitative suite, 6 pillars & ICT Asian Killzones',
            icon: Compass,
            badge: '18 Mods',
            badgeColor: 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/30',
          },
          {
            id: 'chart-derivatives',
            label: 'TradingView Chart & Derivatives',
            desc: 'Interactive live charts, liquidation clusters & funding skew',
            icon: BarChart3,
          },
          {
            id: 'smc-terminal',
            label: 'Smart Money Concepts (SMC)',
            desc: 'Institutional Order Blocks, Fair Value Gaps & BOS / CHoCH',
            icon: Layers,
          },
          {
            id: 'technical-matrix',
            label: 'Multi-Indicator Matrix Grid',
            desc: 'RSI, MACD, Stoch, Bollinger, Supertrend & ADX indicators',
            icon: Sliders,
          },
          {
            id: 'gemini-analyst',
            label: 'AI Bot • Forensic Audit',
            desc: 'Offline Supabase SL Audit, What-If Simulator & Bengali Reports',
            icon: Sparkles,
            badge: 'AUDIT',
            badgeColor: 'bg-amber-500/20 text-amber-300 border border-amber-500/30',
          },
        ],
      },
      {
        title: 'MARKET SCANNERS',
        items: [
          {
            id: 'scanner',
            label: 'Top 100+ Crypto Market Scanner',
            desc: 'All-indicators LONG/SHORT & Confidence % report across 120–350+ coins',
            icon: Compass,
            badge: '100+ Pairs',
            badgeColor: 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30',
          },
          {
            id: 'phase-13-6',
            label: 'Exchange Coverage Monitor',
            desc: 'Multi-exchange USDT Perpetual discovery (Binance, Bybit, Bitget & OKX)',
            icon: TrendingUp,
          },
          {
            id: 'phase-10',
            label: 'Phase 10 Deep Scanner',
            desc: 'Institutional multi-timeframe correlation scanner',
            icon: Activity,
          },
          {
            id: 'news',
            label: 'News & Macro Sentinel',
            desc: 'Fear & Greed Index, economic calendar & Fed sentiment',
            icon: Newspaper,
          },
        ],
      },
      {
        title: 'AUTO-TRADING & BOT CONFIG',
        items: [
          {
            id: 'cornix-modal',
            label: 'Cornix Auto-Trading Config',
            desc: 'Webhook triggers, API keys & auto-trading execution parameters',
            icon: Settings,
            badge: 'Auto-Trade',
            badgeColor: 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30',
            isAction: true,
            action: () => {
              onClose();
              onOpenCornixSettings();
            },
          },
          {
            id: 'settings',
            label: 'Settings & Cloud Automation',
            desc: '24/7 GitHub Actions scanner, Telegram test alerts & secrets guide',
            icon: Settings,
            badge: '24/7',
            badgeColor: 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30',
          },
          {
            id: 'telegram-modal',
            label: 'Telegram Alert Bot Config',
            desc: 'Instant VIP signal broadcast bot token & channel ID setup',
            icon: Send,
            badge: 'Alerts',
            badgeColor: 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30',
            isAction: true,
            action: () => {
              onClose();
              onOpenTelegramSettings();
            },
          },
          {
            id: 'paper-trading',
            label: 'Paper Trading Desk',
            desc: 'Live simulated execution, leverage margin & real-time PnL',
            icon: DollarSign,
          },
          {
            id: 'risk-management',
            label: 'Risk Management Engine',
            desc: 'Quarter-Kelly position sizing, ATR volatility & drawdown safety',
            icon: ShieldAlert,
          },
          {
            id: 'execution-dashboard',
            label: 'Algorithmic Execution Engine',
            desc: 'TWAP, VWAP, Iceberg & smart order routing',
            icon: Zap,
          },
        ],
      },
      {
        title: 'PORTFOLIO & SYSTEM',
        items: [
          {
            id: 'portfolio-overview',
            label: 'Portfolio Overview & Allocation',
            desc: 'Cross-asset allocation, risk exposure & balance breakdown',
            icon: PieChart,
          },
          {
            id: 'pnl-analytics',
            label: 'P&L Analytics & Journal',
            desc: 'Cumulative performance, Sharpe ratio & trade journals',
            icon: BarChart3,
          },
          {
            id: 'backtest-lab',
            label: 'Strategy Backtesting Lab',
            desc: 'Historical strategy simulation & multi-parameter optimization',
            icon: Award,
          },
          {
            id: 'system-monitoring',
            label: 'System Monitoring & Health',
            desc: 'Exchange API latency, websocket states & cycle diagnostics',
            icon: Activity,
          },
          {
            id: 'admin-control',
            label: 'Admin Control Center',
            desc: 'Circuit breakers, pair overrides & telemetry diagnostics',
            icon: ShieldCheck,
            badge: 'Admin',
            badgeColor: 'bg-rose-500/20 text-rose-300 border border-rose-500/30',
          },
        ],
      },
    ],
    [
      signalCount,
      onClose,
      onOpenCornixSettings,
      onOpenTelegramSettings,
    ]
  );

  const filteredSections = useMemo(() => {
    if (!searchQuery.trim()) return sections;
    const query = searchQuery.toLowerCase().trim();
    return sections
      .map((section) => ({
        ...section,
        items: section.items.filter(
          (item) =>
            item.label.toLowerCase().includes(query) ||
            item.desc.toLowerCase().includes(query) ||
            item.id.toLowerCase().includes(query)
        ),
      }))
      .filter((section) => section.items.length > 0);
  }, [sections, searchQuery]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[120] flex">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/75 backdrop-blur-sm transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />

      {/* Drawer Panel */}
      <aside className="relative z-10 w-84 sm:w-96 max-w-[88vw] h-full bg-[#0E121A] border-r border-slate-800 flex flex-col shadow-2xl animate-in slide-in-from-left duration-200">
        {/* Drawer Header */}
        <div className="p-4 border-b border-slate-800 bg-[#121622] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-500 to-cyan-600 flex items-center justify-center shadow-lg shadow-emerald-500/20">
              <Layers className="w-5 h-5 text-white" />
            </div>
            <div>
              <div className="flex items-center gap-1.5">
                <h2 className="text-sm font-extrabold text-white tracking-tight">Asraful Crypto Signal</h2>
                <span className="text-[9px] font-mono px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 font-bold">
                  v11.0
                </span>
              </div>
              <p className="text-[10px] text-slate-400 font-mono">Institutional AI Terminal &amp; Cornix Engine</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-white transition-all"
            aria-label="Close Sidebar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Live Auto-Scan Status Banner */}
        <div className="px-4 py-2.5 bg-[#151B27] border-b border-slate-800/80 flex items-center justify-between gap-2 text-xs font-mono">
          <div className="flex items-center gap-2">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                autoScanEnabled ? 'bg-emerald-400 animate-pulse' : 'bg-amber-400'
              }`}
            />
            <span className="text-[11px] font-bold text-slate-200">
              {autoScanEnabled
                ? `AUTO-SCAN: ${isBatchScanning ? 'Scanning...' : `${nextBatchInSec}s`}`
                : 'AUTO-SCAN: PAUSED'}
            </span>
          </div>
          <button
            type="button"
            onClick={onToggleAutoScan}
            className={`px-2 py-0.5 rounded text-[10px] font-extrabold border transition-all ${
              autoScanEnabled
                ? 'bg-slate-900/80 border-slate-700 text-slate-300 hover:bg-slate-800'
                : 'bg-emerald-600 border-emerald-500 text-white hover:bg-emerald-500'
            }`}
          >
            {autoScanEnabled ? 'Pause' : 'Resume'}
          </button>
        </div>

        {/* Search Input */}
        <div className="p-3 border-b border-slate-800/70 bg-[#0E121A]">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search 20+ trading tools &amp; modules..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#141A25] border border-slate-800 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 transition-all font-mono"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white text-xs"
              >
                ✕
              </button>
            )}
          </div>
        </div>

        {/* Menu Navigation Sections */}
        <nav className="flex-1 overflow-y-auto p-3 space-y-5 font-mono text-xs">
          {filteredSections.map((section) => (
            <div key={section.title} className="space-y-1">
              <div className="px-2.5 py-1 text-[10px] font-extrabold tracking-wider text-slate-400 uppercase">
                {section.title}
              </div>
              <div className="space-y-0.5">
                {section.items.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeTab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        if (item.isAction && item.action) {
                          item.action();
                        } else {
                          onSelectTab(item.id);
                          onClose();
                        }
                      }}
                      className={`w-full text-left px-3 py-2.5 rounded-xl flex items-center justify-between gap-2.5 transition-all group ${
                        isActive
                          ? 'bg-emerald-600/20 border border-emerald-500/50 text-white shadow-lg shadow-emerald-500/10'
                          : 'hover:bg-[#161C28] text-slate-300 hover:text-white border border-transparent'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`p-1.5 rounded-lg shrink-0 ${
                            isActive
                              ? 'bg-emerald-500 text-slate-950'
                              : 'bg-[#181F2C] text-slate-400 group-hover:text-emerald-400 group-hover:bg-[#1C2536]'
                          }`}
                        >
                          <Icon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-xs truncate">{item.label}</span>
                            {item.badge && (
                              <span
                                className={`text-[9px] px-1.5 py-0.2 rounded font-bold shrink-0 ${
                                  item.badgeColor || 'bg-slate-800 text-slate-400'
                                }`}
                              >
                                {item.badge}
                              </span>
                            )}
                          </div>
                          <p className="text-[10px] text-slate-400 font-sans truncate">{item.desc}</p>
                        </div>
                      </div>
                      <ChevronRight
                        className={`w-3.5 h-3.5 shrink-0 transition-transform ${
                          isActive
                            ? 'text-emerald-400 translate-x-0.5'
                            : 'text-slate-600 group-hover:text-slate-400'
                        }`}
                      />
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        {/* Drawer Footer */}
        <div className="p-3 border-t border-slate-800 bg-[#121622] space-y-2 text-[10px] font-mono text-slate-400">
          <div className="flex items-center justify-between">
            <span>Server Time Zone:</span>
            <strong className="text-slate-200">Asia/Dhaka (GMT+6)</strong>
          </div>
          <div className="flex items-center justify-between pt-1 border-t border-slate-800/80">
            <span>Universal Exchanges:</span>
            <div className="flex items-center gap-1.5 text-slate-300">
              <span className="text-emerald-400">Binance</span>
              <span>•</span>
              <span className="text-cyan-400">Bybit</span>
              <span>•</span>
              <span className="text-amber-300">Bitget</span>
              <span>•</span>
              <span className="text-indigo-400">OKX</span>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
};
