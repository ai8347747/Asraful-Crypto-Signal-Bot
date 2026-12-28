import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Calendar,
  Copy,
  Download,
  ExternalLink,
  HelpCircle,
  Lock,
  Search,
  Send,
  Settings2,
  Trash2,
  Upload,
} from 'lucide-react';
import type { NewsSentinelSnapshot } from '../../services/freeNewsEngine';
import {
  computeAuditSummary,
  DELTARIVER_AUDIT_INVENTORY,
  type AuditClassification,
} from '../../utils/deltaRiverAuditInventory';
import {
  DELTARIVER_TRANSLATIONS,
  formatClusterPrice,
  parseWorkspaceTemplate,
  sanitizeAuthorLink,
  serializeWorkspaceTemplate,
  type ClusterConfig,
  type DeltaRiverLanguage,
  type DeltaRiverWorkspaceTemplate,
  type DomConfig,
  type HotkeyBindings,
  type NotificationScheduleConfig,
  type OrderflowAlertRule,
  type OrderflowNotificationItem,
  type ScreenshotJournalEntry,
  type TemplateAuthorMeta,
  type VolumeDivider,
} from '../../utils/deltaRiverEngine';
import {
  DELTARIVER_SAFETY_LOCK,
  type DeltaRiverFeatureFlags,
} from '../../utils/deltaRiverFeatureFlags';

export type DeltaRiverSideToolTab =
  | 'JOURNAL'
  | 'ALERTS'
  | 'CALENDAR'
  | 'SETTINGS'
  | 'AUDIT'
  | 'HELP';

export interface DeltaRiverSideToolsProps {
  activeSubTab: DeltaRiverSideToolTab;
  symbol: string;
  language: DeltaRiverLanguage;
  clusterConfig: ClusterConfig;
  domConfig: DomConfig;
  hotkeys: HotkeyBindings;
  featureFlags: DeltaRiverFeatureFlags;
  screenshots: ScreenshotJournalEntry[];
  notifications: OrderflowNotificationItem[];
  alertRules: OrderflowAlertRule[];
  schedule: NotificationScheduleConfig;
  newsSentinel: NewsSentinelSnapshot | null;
  templates: DeltaRiverWorkspaceTemplate[];
  tickerOverrides: Record<string, Partial<ClusterConfig>>;
  onUpdateClusterConfig: (patch: Partial<ClusterConfig>) => void;
  onUpdateDomConfig: (patch: Partial<DomConfig>) => void;
  onUpdateHotkeys: (next: HotkeyBindings) => void;
  onUpdateFeatureFlags: (next: DeltaRiverFeatureFlags) => void;
  onUpdateScreenshots: (next: ScreenshotJournalEntry[]) => void;
  onUpdateNotifications: (next: OrderflowNotificationItem[]) => void;
  onUpdateAlertRules: (next: OrderflowAlertRule[]) => void;
  onUpdateSchedule: (next: NotificationScheduleConfig) => void;
  onSaveTemplate: (tpl: DeltaRiverWorkspaceTemplate) => void;
  onApplyTemplate: (tpl: DeltaRiverWorkspaceTemplate) => void;
  onDeleteTemplate: (id: string) => void;
  onSaveSymbolOverride: (symbol: string) => void;
  onClearSymbolOverride: (symbol: string) => void;
}

const GOSHA_PAID_ITEMS = DELTARIVER_AUDIT_INVENTORY.filter((item) => item.sectionNumber === 14 || item.status === 'F. SUBSCRIPTION REQUIRED');

export const DeltaRiverSideTools: React.FC<DeltaRiverSideToolsProps> = ({
  activeSubTab,
  symbol,
  language,
  clusterConfig,
  domConfig,
  hotkeys,
  featureFlags,
  screenshots,
  notifications,
  alertRules,
  schedule,
  newsSentinel,
  templates,
  tickerOverrides,
  onUpdateClusterConfig,
  onUpdateDomConfig,
  onUpdateHotkeys,
  onUpdateFeatureFlags,
  onUpdateScreenshots,
  onUpdateNotifications,
  onUpdateAlertRules,
  onUpdateSchedule,
  onSaveTemplate,
  onApplyTemplate,
  onDeleteTemplate,
  onSaveSymbolOverride,
  onClearSymbolOverride,
}) => {
  const t = DELTARIVER_TRANSLATIONS[language] || DELTARIVER_TRANSLATIONS.EN;

  // Journal Composer State
  const [selectedShotId, setSelectedShotId] = useState<string | null>(null);
  const [sigDirection, setSigDirection] = useState<'BUY' | 'SELL'>('BUY');
  const [sigEntry, setSigEntry] = useState<string>('');
  const [sigSl, setSigSl] = useState<string>('');
  const [sigTp, setSigTp] = useState<string>('');
  const [sigThesis, setSigThesis] = useState<string>('');
  const [commentDraft, setCommentDraft] = useState<string>('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Calendar Filters
  const [calCurrencyFilter, setCalCurrencyFilter] = useState<string>('ALL');
  const [calImpactFilter, setCalImpactFilter] = useState<string>('ALL');

  // Settings / Template Author Info
  const [templateName, setTemplateName] = useState<string>('DeltaRiver Custom Profile');
  const [authorName, setAuthorName] = useState<string>('ACSB Quant Desk');
  const [authorBio, setAuthorBio] = useState<string>('Indicator-free footprint & volume profile setup');
  const [authorLink, setAuthorLink] = useState<string>('https://t.me/DeltaRiver_Mind');
  const [templateMessage, setTemplateMessage] = useState<string | null>(null);

  // Audit Filters
  const [auditSearch, setAuditSearch] = useState<string>('');
  const [auditStatusFilter, setAuditStatusFilter] = useState<'ALL' | AuditClassification>('ALL');
  const [auditSectionFilter, setAuditSectionFilter] = useState<string>('ALL');

  const auditSummary = useMemo(() => computeAuditSummary(DELTARIVER_AUDIT_INVENTORY), []);

  const filteredAuditRows = useMemo(() => {
    const q = auditSearch.toLowerCase().trim();
    return DELTARIVER_AUDIT_INVENTORY.filter((row) => {
      if (auditStatusFilter !== 'ALL' && row.status !== auditStatusFilter) return false;
      if (auditSectionFilter !== 'ALL' && String(row.sectionNumber) !== auditSectionFilter) return false;
      if (!q) return true;
      return (
        row.featureName.toLowerCase().includes(q) ||
        row.docReference.toLowerCase().includes(q) ||
        row.sourceLocation.toLowerCase().includes(q) ||
        row.itemNumber.toLowerCase().includes(q)
      );
    });
  }, [auditSearch, auditStatusFilter, auditSectionFilter]);

  const selectedShot = useMemo(
    () => screenshots.find((s) => s.id === selectedShotId) || screenshots[0] || null,
    [screenshots, selectedShotId]
  );

  // =========================================================================
  // 1. SCREENSHOT JOURNAL & SIGNAL COMMUNITY COMPOSER
  // =========================================================================
  if (activeSubTab === 'JOURNAL') {
    const handleAttachSignal = () => {
      if (!selectedShot) return;
      const entryNum = Number(sigEntry) || selectedShot.price;
      const slNum = Number(sigSl) || undefined;
      const tpNum = Number(sigTp) || undefined;
      onUpdateScreenshots(
        screenshots.map((s) =>
          s.id === selectedShot.id
            ? {
                ...s,
                trigger: 'SIGNAL',
                signal: {
                  direction: sigDirection,
                  entryPrice: entryNum,
                  stopLoss: slNum,
                  takeProfit: tpNum,
                  description: sigThesis.trim() || 'Order-flow cluster & POC confirmation',
                  publishedToLocalFeed: true,
                  comments: s.signal?.comments || [],
                },
              }
            : s
        )
      );
      setSigThesis('');
    };

    const handleCopyTelegramMarkdown = (shot: ScreenshotJournalEntry) => {
      const lines = [
        `DeltaRiver Order-Flow Setup: ${shot.symbol} (${shot.timeframe})`,
        shot.signal ? `Direction: ${shot.signal.direction}` : `Reference Price: ${formatClusterPrice(shot.price)}`,
        shot.signal ? `Entry: ${formatClusterPrice(shot.signal.entryPrice)}` : '',
        shot.signal?.stopLoss ? `SL: ${formatClusterPrice(shot.signal.stopLoss)}` : '',
        shot.signal?.takeProfit ? `TP: ${formatClusterPrice(shot.signal.takeProfit)}` : '',
        shot.signal?.description ? `Thesis: ${shot.signal.description}` : '',
        `Captured: ${new Date(shot.createdAt).toISOString()}`,
      ]
        .filter(Boolean)
        .join('\n');
      navigator.clipboard?.writeText(lines).catch(() => {});
      setCopiedId(shot.id);
      setTimeout(() => setCopiedId(null), 1800);
    };

    return (
      <div className="rounded-lg border border-slate-800 bg-[#111622] p-3 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">{t.journalTitle}</h3>
            <p className="text-[11px] text-slate-400">
              Canvas PNG history, trade screenshots &amp; manual Telegram signal markdown formatter (zero auto-send)
            </p>
          </div>
          <a
            href="https://t.me/DeltaRiver_Mind"
            target="_blank"
            rel="noopener noreferrer"
            className="px-2.5 py-1 rounded border border-sky-500/40 bg-sky-500/10 text-sky-300 hover:text-white flex items-center gap-1 text-[11px]"
          >
            <span>DeltaRiver.Mind</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>

        {screenshots.length === 0 ? (
          <div className="p-6 rounded border border-slate-800 bg-[#0b101b] text-center text-slate-400">
            No screenshots captured yet. Press <kbd className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-200">PNG</kbd>{' '}
            on any chart or open/close a shadow order to record snapshots.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
            <div className="lg:col-span-5 space-y-1.5 max-h-80 overflow-y-auto pr-1">
              {screenshots.map((shot) => (
                <button
                  key={shot.id}
                  type="button"
                  onClick={() => {
                    setSelectedShotId(shot.id);
                    setSigEntry(String(shot.price));
                  }}
                  className={`w-full text-left p-2 rounded border flex items-center justify-between gap-2 cursor-pointer ${
                    selectedShot?.id === shot.id
                      ? 'border-sky-500/60 bg-sky-950/25'
                      : 'border-slate-800 bg-[#0b101b] hover:border-slate-700'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-mono font-semibold text-slate-200 truncate">
                      {shot.symbol} · {shot.timeframe} · {shot.trigger}
                    </div>
                    <div className="text-[10.5px] text-slate-400 font-mono tabular-nums">
                      ${formatClusterPrice(shot.price)} · {new Date(shot.createdAt).toLocaleString()}
                    </div>
                  </div>
                  {shot.signal && (
                    <span
                      className={`text-[10px] font-mono font-bold ${
                        shot.signal.direction === 'BUY' ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {shot.signal.direction}
                    </span>
                  )}
                </button>
              ))}
            </div>

            {selectedShot && (
              <div className="lg:col-span-7 space-y-2.5">
                <div className="rounded border border-slate-800 bg-[#0b101b] overflow-hidden">
                  <img
                    src={selectedShot.dataUrl}
                    alt={`${selectedShot.symbol} snapshot`}
                    className="w-full max-h-56 object-contain bg-[#0b101b]"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <a
                      href={selectedShot.dataUrl}
                      download={`deltariver_${selectedShot.symbol}_${selectedShot.timeframe}.png`}
                      className="px-2.5 py-1 rounded border border-slate-700 bg-[#0b101b] text-slate-200 hover:text-white flex items-center gap-1 text-[11px]"
                    >
                      <Download className="w-3 h-3" /> Save PNG
                    </a>
                    <button
                      type="button"
                      onClick={() => handleCopyTelegramMarkdown(selectedShot)}
                      className="px-2.5 py-1 rounded border border-slate-700 bg-[#0b101b] text-sky-300 hover:text-white flex items-center gap-1 text-[11px] cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                      <span>{copiedId === selectedShot.id ? 'Copied' : 'Copy Signal Text'}</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateScreenshots(screenshots.filter((s) => s.id !== selectedShot.id));
                      setSelectedShotId(null);
                    }}
                    className="px-2 py-1 rounded border border-rose-500/40 text-rose-300 hover:bg-rose-950/30 flex items-center gap-1 text-[11px] cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" /> Delete
                  </button>
                </div>

                {/* Signal Composer */}
                <div className="p-2.5 rounded border border-slate-800 bg-[#0b101b] space-y-2">
                  <div className="text-[11px] font-medium text-slate-300">Attach Signal Thesis to Snapshot</div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                    <select
                      value={sigDirection}
                      onChange={(e) => setSigDirection(e.target.value as 'BUY' | 'SELL')}
                      className="px-2 py-1 rounded border border-slate-700 bg-[#111622] text-slate-200"
                    >
                      <option value="BUY">BUY Signal</option>
                      <option value="SELL">SELL Signal</option>
                    </select>
                    <input
                      type="text"
                      value={sigEntry}
                      onChange={(e) => setSigEntry(e.target.value)}
                      placeholder="Entry"
                      className="px-2 py-1 rounded border border-slate-700 bg-[#111622] text-slate-200 font-mono"
                    />
                    <input
                      type="text"
                      value={sigSl}
                      onChange={(e) => setSigSl(e.target.value)}
                      placeholder="SL"
                      className="px-2 py-1 rounded border border-slate-700 bg-[#111622] text-slate-200 font-mono"
                    />
                    <input
                      type="text"
                      value={sigTp}
                      onChange={(e) => setSigTp(e.target.value)}
                      placeholder="TP"
                      className="px-2 py-1 rounded border border-slate-700 bg-[#111622] text-slate-200 font-mono"
                    />
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={sigThesis}
                      onChange={(e) => setSigThesis(e.target.value)}
                      placeholder="Order-flow rationale (e.g. Stacked Buy Imbalance + D1 POC bounce)..."
                      className="flex-1 px-2 py-1 rounded border border-slate-700 bg-[#111622] text-slate-200 text-[11px]"
                    />
                    <button
                      type="button"
                      onClick={handleAttachSignal}
                      className="px-3 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white font-medium text-[11px] flex items-center gap-1 cursor-pointer"
                    >
                      <Send className="w-3 h-3" /> Save Signal
                    </button>
                  </div>

                  {/* Self-review notes */}
                  {selectedShot.signal && (
                    <div className="pt-2 border-t border-slate-800 space-y-1.5">
                      <div className="text-[11px] text-slate-300">
                        {selectedShot.signal.direction} · Entry {formatClusterPrice(selectedShot.signal.entryPrice)} ·{' '}
                        {selectedShot.signal.description}
                      </div>
                      <div className="flex gap-1.5">
                        <input
                          type="text"
                          value={commentDraft}
                          onChange={(e) => setCommentDraft(e.target.value)}
                          placeholder="Add trade review note..."
                          className="flex-1 px-2 py-1 rounded border border-slate-700 bg-[#111622] text-slate-200 text-[11px]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            if (!commentDraft.trim()) return;
                            onUpdateScreenshots(
                              screenshots.map((s) =>
                                s.id === selectedShot.id && s.signal
                                  ? {
                                      ...s,
                                      signal: {
                                        ...s.signal,
                                        comments: [
                                          ...s.signal.comments,
                                          { id: `c_${Date.now()}`, text: commentDraft.trim(), createdAt: Date.now() },
                                        ],
                                      },
                                    }
                                  : s
                              )
                            );
                            setCommentDraft('');
                          }}
                          className="px-2.5 py-1 rounded border border-slate-700 text-slate-200 text-[11px] cursor-pointer"
                        >
                          Note
                        </button>
                      </div>
                      {selectedShot.signal.comments.map((c) => (
                        <div key={c.id} className="text-[10.5px] text-slate-400">
                          • {c.text}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        <div className="text-[10.5px] text-slate-500">
          Community Author Rankings (Weekly / Monthly / Achievements) require external DeltaRiver.Mind server data (G. EXTERNAL DATA REQUIRED) and are not fabricated locally.
        </div>
      </div>
    );
  }

  // =========================================================================
  // 2. ORDER-FLOW NOTIFICATION CENTER & SCHEDULE
  // =========================================================================
  if (activeSubTab === 'ALERTS') {
    const allEnabled = alertRules.every((r) => r.enabled);
    return (
      <div className="rounded-lg border border-slate-800 bg-[#111622] p-3 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">{t.alertsTitle}</h3>
            <p className="text-[11px] text-slate-400">
              Local real-time order-flow alert log &amp; working-hours schedule (Frontend Telegram auto-send locked OFF)
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onUpdateAlertRules(alertRules.map((r) => ({ ...r, enabled: !allEnabled })))}
              className="px-2.5 py-1 rounded border border-slate-700 bg-[#0b101b] text-slate-200 hover:text-white text-[11px] cursor-pointer"
            >
              {allEnabled ? 'Mute All Rules' : 'Enable All Rules'}
            </button>
            <button
              type="button"
              onClick={() => onUpdateNotifications([])}
              className="px-2.5 py-1 rounded border border-slate-700 bg-[#0b101b] text-slate-400 hover:text-rose-300 text-[11px] cursor-pointer"
            >
              Clear Log
            </button>
          </div>
        </div>

        {/* Schedule & Preferences */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="p-2.5 rounded border border-slate-800 bg-[#0b101b] space-y-2 text-[11px]">
            <div className="font-medium text-slate-200 flex items-center gap-1.5">
              <Bell className="w-3.5 h-3.5 text-sky-400" /> Schedule &amp; Working Hours
            </div>
            <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={schedule.respectWorkingHours}
                onChange={(e) => onUpdateSchedule({ ...schedule, respectWorkingHours: e.target.checked })}
                className="accent-sky-400"
              />
              <span>Restrict Alerts to Working Hours</span>
            </label>
            <div className="flex items-center gap-2 text-slate-400">
              <span>Hours:</span>
              <input
                type="number"
                min={0}
                max={23}
                value={schedule.startHour}
                onChange={(e) => onUpdateSchedule({ ...schedule, startHour: Math.max(0, Math.min(23, Number(e.target.value) || 0)) })}
                className="w-14 px-2 py-0.5 rounded border border-slate-800 bg-[#111622] text-slate-200 font-mono"
              />
              <span>to</span>
              <input
                type="number"
                min={0}
                max={23}
                value={schedule.endHour}
                onChange={(e) => onUpdateSchedule({ ...schedule, endHour: Math.max(0, Math.min(23, Number(e.target.value) || 23)) })}
                className="w-14 px-2 py-0.5 rounded border border-slate-800 bg-[#111622] text-slate-200 font-mono"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1">
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((dName, idx) => {
                const active = schedule.activeDays.includes(idx);
                return (
                  <button
                    key={dName}
                    type="button"
                    onClick={() =>
                      onUpdateSchedule({
                        ...schedule,
                        activeDays: active
                          ? schedule.activeDays.filter((d) => d !== idx)
                          : [...schedule.activeDays, idx].sort(),
                      })
                    }
                    className={`px-2 py-0.5 rounded border text-[10.5px] cursor-pointer ${
                      active
                        ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                        : 'border-slate-800 text-slate-500'
                    }`}
                  >
                    {dName}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="p-2.5 rounded border border-slate-800 bg-[#0b101b] space-y-2 text-[11px]">
            <div className="font-medium text-slate-200">Order-Flow Trigger Rules</div>
            {alertRules.map((rule) => (
              <div key={rule.id} className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-800/70 last:border-0">
                <label className="flex items-center gap-2 text-slate-300 cursor-pointer min-w-0">
                  <input
                    type="checkbox"
                    checked={rule.enabled}
                    onChange={(e) =>
                      onUpdateAlertRules(
                        alertRules.map((r) => (r.id === rule.id ? { ...r, enabled: e.target.checked } : r))
                      )
                    }
                    className="accent-sky-400"
                  />
                  <span className="truncate">{rule.name}</span>
                </label>
                <div className="flex items-center gap-1.5 shrink-0">
                  <select
                    value={rule.directionFilter}
                    onChange={(e) =>
                      onUpdateAlertRules(
                        alertRules.map((r) =>
                          r.id === rule.id
                            ? { ...r, directionFilter: e.target.value as 'BOTH' | 'BUY' | 'SELL' }
                            : r
                        )
                      )
                    }
                    className="px-1.5 py-0.5 rounded border border-slate-800 bg-[#111622] text-slate-300 text-[10.5px]"
                  >
                    <option value="BOTH">Both</option>
                    <option value="BUY">Buy</option>
                    <option value="SELL">Sell</option>
                  </select>
                  <input
                    type="number"
                    value={rule.thresholdValue}
                    onChange={(e) =>
                      onUpdateAlertRules(
                        alertRules.map((r) =>
                          r.id === rule.id
                            ? { ...r, thresholdValue: Math.max(1, Number(e.target.value) || 1) }
                            : r
                        )
                      )
                    }
                    className="w-20 px-1.5 py-0.5 rounded border border-slate-800 bg-[#111622] text-slate-200 font-mono text-[10.5px]"
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Live Triggered History */}
        <div className="space-y-1.5 max-h-56 overflow-y-auto">
          {notifications.length === 0 ? (
            <div className="p-4 rounded border border-slate-800 bg-[#0b101b] text-slate-500 text-center text-[11px]">
              Listening on {symbol} for Big Trades, Impulse FVGs, Volume Spikes &amp; CVD Thresholds...
            </div>
          ) : (
            notifications.map((n) => (
              <div
                key={n.id}
                className="p-2 rounded border border-slate-800 bg-[#0b101b] flex items-center justify-between gap-2 text-[11px]"
              >
                <div>
                  <div className="font-medium text-slate-200">{n.title}</div>
                  <div className="text-slate-400 font-mono">{n.detail}</div>
                </div>
                <span className="text-[10px] text-slate-500 font-mono shrink-0">
                  {new Date(n.createdAt).toLocaleTimeString()}
                </span>
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // 3. CONFIGURABLE ECONOMIC CALENDAR & NEWS
  // =========================================================================
  if (activeSubTab === 'CALENDAR') {
    const rawEvents = newsSentinel?.usdHighImpactEvents || [];
    const events = rawEvents.filter((ev) => {
      if (calCurrencyFilter !== 'ALL' && ev.country !== calCurrencyFilter) return false;
      if (calImpactFilter !== 'ALL' && ev.impact.toUpperCase() !== calImpactFilter) return false;
      return true;
    });
    const currencies = Array.from(new Set(rawEvents.map((e) => e.country).filter(Boolean)));
    const headlines = newsSentinel?.allHeadlines?.length
      ? newsSentinel.allHeadlines
      : newsSentinel?.topHeadlines || [];

    return (
      <div className="rounded-lg border border-slate-800 bg-[#111622] p-3 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800">
          <div>
            <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-1.5">
              <Calendar className="w-4 h-4 text-sky-400" />
              <span>{t.calendarTitle}</span>
            </h3>
            <p className="text-[11px] text-slate-400">
              Live macro schedule &amp; fundamental headlines from /api/news/sentinel
            </p>
          </div>
          <div className="flex items-center gap-1.5 text-[11px]">
            <select
              value={calCurrencyFilter}
              onChange={(e) => setCalCurrencyFilter(e.target.value)}
              className="px-2 py-1 rounded border border-slate-800 bg-[#0b101b] text-slate-200"
            >
              <option value="ALL">All Currencies</option>
              {currencies.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <select
              value={calImpactFilter}
              onChange={(e) => setCalImpactFilter(e.target.value)}
              className="px-2 py-1 rounded border border-slate-800 bg-[#0b101b] text-slate-200"
            >
              <option value="ALL">All Impact</option>
              <option value="HIGH">High Impact</option>
              <option value="MEDIUM">Medium Impact</option>
              <option value="LOW">Low Impact</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          <div className="space-y-1.5 max-h-72 overflow-y-auto">
            {events.length === 0 ? (
              <div className="p-4 rounded border border-slate-800 bg-[#0b101b] text-slate-500 text-center">
                No matching scheduled macro events returned right now.
              </div>
            ) : (
              events.map((ev, idx) => (
                <div
                  key={`${ev.dateIso}_${ev.title}_${idx}`}
                  className="p-2 rounded border border-slate-800 bg-[#0b101b] flex items-center justify-between gap-2 text-[11px]"
                >
                  <div>
                    <div className="font-medium text-slate-200">
                      {ev.country} · {ev.title}
                    </div>
                    <div className="text-slate-400 font-mono">
                      {ev.dhakaTime} · Forecast {ev.forecast || '--'} · Prev {ev.previous || '--'}
                    </div>
                  </div>
                  <span
                    className={`font-mono text-[10px] font-bold ${
                      ev.impact.toUpperCase() === 'HIGH'
                        ? 'text-rose-400'
                        : ev.impact.toUpperCase() === 'MEDIUM'
                        ? 'text-amber-400'
                        : 'text-slate-400'
                    }`}
                  >
                    {ev.impact.toUpperCase()}
                  </span>
                </div>
              ))
            )}
          </div>

          <div className="space-y-1.5 max-h-72 overflow-y-auto">
            {headlines.slice(0, 10).map((item) => (
              <div key={item.id} className="p-2 rounded border border-slate-800 bg-[#0b101b] text-[11px]">
                <div className="text-slate-200 font-medium">{item.title}</div>
                <div className="text-slate-400 font-mono">
                  {item.source} · {item.tag} · {item.ageLabel}
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="text-[10.5px] text-slate-500">
          CME FX Options &amp; Spot Market Capitalization require licensed external CME/FX feeds (G. EXTERNAL DATA REQUIRED); crypto Deribit options max-pain analytics remain active in Analytics.
        </div>
      </div>
    );
  }

  // =========================================================================
  // 4. SETTINGS, TEMPLATES, FEATURE FLAGS & BACKUP
  // =========================================================================
  if (activeSubTab === 'SETTINGS') {
    const handleCreateAndSaveTemplate = () => {
      const cleanUrl = sanitizeAuthorLink(authorLink);
      const author: TemplateAuthorMeta = {
        authorName: authorName.trim() || 'ACSB Trader',
        authorBio: authorBio.trim(),
        authorLinks: cleanUrl ? [cleanUrl] : [],
      };
      const tpl: DeltaRiverWorkspaceTemplate = {
        schemaVersion: '1.0.0',
        id: `tpl_${Date.now()}`,
        name: templateName.trim() || 'Custom Workspace',
        exportedAt: Date.now(),
        author,
        language,
        clusterConfig,
        domConfig,
        hotkeys,
        tickerOverrides,
      };
      onSaveTemplate(tpl);
      setTemplateMessage(`Saved template "${tpl.name}" locally.`);
    };

    const handleDownloadBackupJson = () => {
      const tpl: DeltaRiverWorkspaceTemplate = {
        schemaVersion: '1.0.0',
        id: `tpl_export_${Date.now()}`,
        name: templateName.trim() || 'DeltaRiver Backup',
        exportedAt: Date.now(),
        author: {
          authorName,
          authorBio,
          authorLinks: sanitizeAuthorLink(authorLink) ? [sanitizeAuthorLink(authorLink)!] : [],
        },
        language,
        clusterConfig,
        domConfig,
        hotkeys,
        tickerOverrides,
      };
      const blob = new Blob([serializeWorkspaceTemplate(tpl)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `deltariver_template_${Date.now()}.json`;
      a.click();
      URL.revokeObjectURL(url);
    };

    const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const parsed = parseWorkspaceTemplate(String(reader.result || ''));
        if (!parsed) {
          setTemplateMessage('Invalid template JSON schema.');
          return;
        }
        onSaveTemplate(parsed);
        onApplyTemplate(parsed);
        setTemplateMessage(`Imported & applied "${parsed.name}" by ${parsed.author.authorName}.`);
      };
      reader.readAsText(file);
    };

    return (
      <div className="rounded-lg border border-slate-800 bg-[#111622] p-3 space-y-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800">
          <div>
            <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-1.5">
              <Settings2 className="w-4 h-4 text-sky-400" />
              <span>{t.settingsTitle}</span>
            </h3>
            <p className="text-[11px] text-slate-400">
              Cluster styling, Volume formatting, Hotkeys, Per-symbol overrides &amp; JSON Workspace Templates
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onSaveSymbolOverride(symbol)}
              className="px-2.5 py-1 rounded border border-sky-500/40 bg-sky-500/10 text-sky-300 text-[11px] cursor-pointer"
            >
              Save {symbol} Override
            </button>
            {tickerOverrides[symbol] && (
              <button
                type="button"
                onClick={() => onClearSymbolOverride(symbol)}
                className="px-2.5 py-1 rounded border border-slate-700 text-slate-300 text-[11px] cursor-pointer"
              >
                Clear Override
              </button>
            )}
          </div>
        </div>

        {/* Cluster & Volume Configuration */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[11px]">
          <div className="p-2.5 rounded border border-slate-800 bg-[#0b101b] space-y-2">
            <div className="font-medium text-slate-200">Cluster Aesthetics &amp; Colors</div>
            <div className="grid grid-cols-2 gap-2">
              <label className="flex items-center justify-between text-slate-400">
                <span>Buy Color</span>
                <input
                  type="color"
                  value={clusterConfig.buyColor}
                  onChange={(e) => onUpdateClusterConfig({ buyColor: e.target.value })}
                  className="w-7 h-5 bg-transparent border-0 cursor-pointer"
                />
              </label>
              <label className="flex items-center justify-between text-slate-400">
                <span>Sell Color</span>
                <input
                  type="color"
                  value={clusterConfig.sellColor}
                  onChange={(e) => onUpdateClusterConfig({ sellColor: e.target.value })}
                  className="w-7 h-5 bg-transparent border-0 cursor-pointer"
                />
              </label>
              <label className="flex items-center justify-between text-slate-400">
                <span>POC Color</span>
                <input
                  type="color"
                  value={clusterConfig.pocColor}
                  onChange={(e) => onUpdateClusterConfig({ pocColor: e.target.value })}
                  className="w-7 h-5 bg-transparent border-0 cursor-pointer"
                />
              </label>
              <label className="flex items-center justify-between text-slate-400">
                <span>Canvas Bg</span>
                <input
                  type="color"
                  value={clusterConfig.backgroundColor}
                  onChange={(e) => onUpdateClusterConfig({ backgroundColor: e.target.value })}
                  className="w-7 h-5 bg-transparent border-0 cursor-pointer"
                />
              </label>
            </div>
            <label className="block text-slate-400">
              <span>Transparency ({Math.round(clusterConfig.clusterAlpha * 100)}%)</span>
              <input
                type="range"
                min={0.15}
                max={1}
                step={0.05}
                value={clusterConfig.clusterAlpha}
                onChange={(e) => onUpdateClusterConfig({ clusterAlpha: Number(e.target.value) })}
                className="w-full accent-sky-400"
              />
            </label>
            <label className="block text-slate-400">
              <span>Number Scale ({clusterConfig.numberScale}x)</span>
              <input
                type="range"
                min={0.8}
                max={1.35}
                step={0.05}
                value={clusterConfig.numberScale}
                onChange={(e) => onUpdateClusterConfig({ numberScale: Number(e.target.value) })}
                className="w-full accent-sky-400"
              />
            </label>
            <div className="flex flex-wrap gap-3 pt-1">
              <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={clusterConfig.showBodyAndShadow}
                  onChange={(e) => onUpdateClusterConfig({ showBodyAndShadow: e.target.checked })}
                  className="accent-sky-400"
                />
                <span>Body/Wick</span>
              </label>
              <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={clusterConfig.highlightBarPoc}
                  onChange={(e) => onUpdateClusterConfig({ highlightBarPoc: e.target.checked })}
                  className="accent-sky-400"
                />
                <span>Bar POC</span>
              </label>
              <label className="flex items-center gap-1.5 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={clusterConfig.highlightMaxDelta}
                  onChange={(e) => onUpdateClusterConfig({ highlightMaxDelta: e.target.checked })}
                  className="accent-sky-400"
                />
                <span>Max Delta</span>
              </label>
            </div>
          </div>

          <div className="p-2.5 rounded border border-slate-800 bg-[#0b101b] space-y-2">
            <div className="font-medium text-slate-200">Volume Precision, Divider &amp; Filters</div>
            <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={clusterConfig.volumeAutoMode}
                onChange={(e) => onUpdateClusterConfig({ volumeAutoMode: e.target.checked })}
                className="accent-sky-400"
              />
              <span>Volume Auto Scaling (K/M/B)</span>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1 text-slate-400">
                <span>Divider</span>
                <select
                  value={clusterConfig.volumeDivider}
                  onChange={(e) => onUpdateClusterConfig({ volumeDivider: Number(e.target.value) as VolumeDivider })}
                  className="w-full px-2 py-1 rounded border border-slate-800 bg-[#111622] text-slate-200 font-mono"
                >
                  <option value={1}>1</option>
                  <option value={1000}>1,000 (K)</option>
                  <option value={10000}>10,000</option>
                  <option value={100000}>100,000</option>
                  <option value={1000000}>1,000,000 (M)</option>
                </select>
              </label>
              <label className="space-y-1 text-slate-400">
                <span>Decimals</span>
                <input
                  type="number"
                  min={0}
                  max={4}
                  value={clusterConfig.volumeDecimals}
                  onChange={(e) => onUpdateClusterConfig({ volumeDecimals: Math.max(0, Math.min(4, Number(e.target.value) || 0)) })}
                  className="w-full px-2 py-1 rounded border border-slate-800 bg-[#111622] text-slate-200 font-mono"
                />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1 text-slate-400">
                <span>Min Order $</span>
                <input
                  type="number"
                  min={0}
                  step={500}
                  value={clusterConfig.volumeFilterMinOrderUsd}
                  onChange={(e) => onUpdateClusterConfig({ volumeFilterMinOrderUsd: Math.max(0, Number(e.target.value) || 0) })}
                  className="w-full px-2 py-1 rounded border border-slate-800 bg-[#111622] text-slate-200 font-mono"
                />
              </label>
              <label className="space-y-1 text-slate-400">
                <span>Big Trade $</span>
                <input
                  type="number"
                  min={1000}
                  step={5000}
                  value={clusterConfig.bigTradeMinUsd}
                  onChange={(e) => onUpdateClusterConfig({ bigTradeMinUsd: Math.max(1000, Number(e.target.value) || 25000) })}
                  className="w-full px-2 py-1 rounded border border-slate-800 bg-[#111622] text-slate-200 font-mono"
                />
              </label>
            </div>
            <label className="flex items-center justify-between gap-2 text-slate-400">
              <span>Local Profile Candles</span>
              <input
                type="number"
                min={6}
                max={120}
                value={clusterConfig.localProfileCommonCandles}
                onChange={(e) => onUpdateClusterConfig({ localProfileCommonCandles: Math.max(6, Number(e.target.value) || 24) })}
                className="w-20 px-2 py-0.5 rounded border border-slate-800 bg-[#111622] text-slate-200 font-mono"
              />
            </label>
          </div>

          <div className="p-2.5 rounded border border-slate-800 bg-[#0b101b] space-y-2">
            <div className="font-medium text-slate-200">Hotkeys &amp; Feature Flags</div>
            <div className="grid grid-cols-2 gap-1.5 font-mono">
              <label className="text-slate-400">
                <span>Last Obj</span>
                <input
                  type="text"
                  maxLength={1}
                  value={hotkeys.selectLastObjectKey}
                  onChange={(e) => onUpdateHotkeys({ ...hotkeys, selectLastObjectKey: e.target.value || 'l' })}
                  className="w-full mt-0.5 px-2 py-0.5 rounded border border-slate-800 bg-[#111622] text-slate-200"
                />
              </label>
              <label className="text-slate-400">
                <span>Screenshot</span>
                <input
                  type="text"
                  maxLength={1}
                  value={hotkeys.screenshotKey}
                  onChange={(e) => onUpdateHotkeys({ ...hotkeys, screenshotKey: e.target.value || 's' })}
                  className="w-full mt-0.5 px-2 py-0.5 rounded border border-slate-800 bg-[#111622] text-slate-200"
                />
              </label>
            </div>
            <div className="space-y-1 pt-1">
              {(
                [
                  ['clusterChartEngine', 'Cluster Chart Engine'],
                  ['volumeAndProfileTools', 'Volume & Profile Tools'],
                  ['liveDomAndHeatmap', 'DOM & Live Heatmap'],
                  ['graphicalEditor', 'Graphical Editor'],
                  ['shadowTradingPanel', 'Shadow Trading Panel'],
                  ['inAppOrderflowAlerts', 'Order-Flow Alerts'],
                  ['screenshotJournal', 'Screenshot Journal'],
                ] as [keyof DeltaRiverFeatureFlags, string][]
              ).map(([fk, label]) => (
                <label key={fk} className="flex items-center justify-between text-slate-300 cursor-pointer">
                  <span>{label}</span>
                  <input
                    type="checkbox"
                    checked={featureFlags[fk]}
                    onChange={(e) => onUpdateFeatureFlags({ ...featureFlags, [fk]: e.target.checked })}
                    className="accent-sky-400"
                  />
                </label>
              ))}
            </div>
          </div>
        </div>

        {/* Templates & Author Metadata */}
        <div className="p-3 rounded border border-slate-800 bg-[#0b101b] space-y-2.5 text-[11px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-medium text-slate-200">Workspace Templates &amp; Full Backup</div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleDownloadBackupJson}
                className="px-2.5 py-1 rounded border border-slate-700 bg-[#111622] text-slate-200 hover:text-white flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3 h-3" /> Export JSON
              </button>
              <label className="px-2.5 py-1 rounded border border-slate-700 bg-[#111622] text-slate-200 hover:text-white flex items-center gap-1 cursor-pointer">
                <Upload className="w-3 h-3" /> Import JSON
                <input type="file" accept="application/json,.json" className="hidden" onChange={handleImportFile} />
              </label>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <input
              type="text"
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
              placeholder="Template Name"
              className="px-2 py-1 rounded border border-slate-800 bg-[#111622] text-slate-200"
            />
            <input
              type="text"
              value={authorName}
              onChange={(e) => setAuthorName(e.target.value)}
              placeholder="Author Name"
              className="px-2 py-1 rounded border border-slate-800 bg-[#111622] text-slate-200"
            />
            <input
              type="text"
              value={authorBio}
              onChange={(e) => setAuthorBio(e.target.value)}
              placeholder="Author Info / Notes"
              className="px-2 py-1 rounded border border-slate-800 bg-[#111622] text-slate-200"
            />
            <div className="flex gap-1.5">
              <input
                type="text"
                value={authorLink}
                onChange={(e) => setAuthorLink(e.target.value)}
                placeholder="https://t.me/..."
                className="flex-1 px-2 py-1 rounded border border-slate-800 bg-[#111622] text-slate-200"
              />
              <button
                type="button"
                onClick={handleCreateAndSaveTemplate}
                className="px-3 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white font-medium cursor-pointer"
              >
                Save
              </button>
            </div>
          </div>

          {templateMessage && <div className="text-emerald-400">{templateMessage}</div>}

          {templates.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 pt-1">
              {templates.map((tpl) => (
                <div
                  key={tpl.id}
                  className="p-2 rounded border border-slate-800 bg-[#111622] flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-slate-200 truncate">{tpl.name}</div>
                    <div className="text-[10px] text-slate-400 truncate">
                      By {tpl.author.authorName}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onApplyTemplate(tpl)}
                      className="px-2 py-0.5 rounded bg-sky-500/20 text-sky-300 cursor-pointer"
                    >
                      Use
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteTemplate(tpl.id)}
                      className="p-1 text-slate-400 hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // 5. COMPLETE AUDIT MATRIX & LOCKED GOSHA SUBSCRIPTION MODULE
  // =========================================================================
  if (activeSubTab === 'AUDIT') {
    const sections = Array.from(new Set(DELTARIVER_AUDIT_INVENTORY.map((i) => i.sectionNumber)));

    return (
      <div className="space-y-3 text-xs">
        {/* Audit Summary Strip */}
        <div className="rounded-lg border border-slate-800 bg-[#111622] p-3 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800">
            <div>
              <h3 className="text-sm font-semibold text-slate-100">{t.auditTitle}</h3>
              <p className="text-[11px] text-slate-400">
                Complete audit vs DeltaRiver User Manual v0.9.3.8 · Real-Time Live Feed · GOSHA Unlocked · Zero Technical Indicators
              </p>
            </div>
            <div className="font-mono text-[11px] text-slate-300 tabular-nums">
              Total Items: <strong className="text-white">{auditSummary.total}</strong>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 font-mono text-[11px] tabular-nums">
            {(Object.keys(auditSummary.byStatus) as AuditClassification[]).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setAuditStatusFilter(auditStatusFilter === st ? 'ALL' : st)}
                className={`p-2 rounded border text-left cursor-pointer ${
                  auditStatusFilter === st
                    ? 'border-sky-500/60 bg-sky-950/30'
                    : 'border-slate-800 bg-[#0b101b] hover:border-slate-700'
                }`}
              >
                <div className="text-[10px] text-slate-400 truncate">{st}</div>
                <div className="text-sm font-semibold text-slate-100">{auditSummary.byStatus[st]}</div>
              </button>
            ))}
          </div>

          {/* Filters */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Filter by feature, source file, or v0.9.3.8 doc ref..."
                className="w-full pl-8 pr-3 py-1 rounded border border-slate-800 bg-[#0b101b] text-slate-200 text-[11px]"
              />
            </div>
            <select
              value={auditSectionFilter}
              onChange={(e) => setAuditSectionFilter(e.target.value)}
              className="px-2 py-1 rounded border border-slate-800 bg-[#0b101b] text-slate-200 text-[11px]"
            >
              <option value="ALL">All Categories (1–14)</option>
              {sections.map((sec) => {
                const title =
                  DELTARIVER_AUDIT_INVENTORY.find((i) => i.sectionNumber === sec)?.sectionTitle || '';
                return (
                  <option key={sec} value={String(sec)}>
                    {sec}. {title}
                  </option>
                );
              })}
            </select>
          </div>

          {/* Audit Table */}
          <div className="rounded border border-slate-800 bg-[#0b101b] max-h-80 overflow-auto">
            <table className="w-full text-left border-collapse text-[11px]">
              <thead className="sticky top-0 bg-[#111622] text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="py-1.5 px-2.5">Item</th>
                  <th className="py-1.5 px-2.5">Feature &amp; Doc Ref</th>
                  <th className="py-1.5 px-2.5">Baseline</th>
                  <th className="py-1.5 px-2.5">Current Status</th>
                  <th className="py-1.5 px-2.5">Source / Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {filteredAuditRows.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-800/25">
                    <td className="py-1.5 px-2.5 font-mono text-slate-400 whitespace-nowrap">
                      {row.itemNumber}
                    </td>
                    <td className="py-1.5 px-2.5">
                      <div className="text-slate-200 font-medium">{row.featureName}</div>
                      <div className="text-[10px] text-slate-500">{row.docReference}</div>
                    </td>
                    <td className="py-1.5 px-2.5 font-mono text-[10px] text-slate-400 whitespace-nowrap">
                      {row.baselineStatus}
                    </td>
                    <td className="py-1.5 px-2.5 font-mono text-[10.5px] whitespace-nowrap">
                      <span
                        className={
                          row.status.startsWith('A.')
                            ? 'text-emerald-400'
                            : row.status.startsWith('B.')
                            ? 'text-sky-400'
                            : row.status.startsWith('F.')
                            ? 'text-amber-400'
                            : row.status.startsWith('G.') || row.status.startsWith('E.')
                            ? 'text-slate-400'
                            : 'text-rose-400'
                        }
                      >
                        {row.status}
                      </span>
                    </td>
                    <td className="py-1.5 px-2.5 text-[10.5px] text-slate-400">
                      <div className="font-mono text-slate-300">{row.sourceLocation}</div>
                      {row.remainingWork !== 'None' && (
                        <div className="text-slate-500">{row.remainingWork}</div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Cleanly Separated GOSHA Subscription Module */}
        <div className="rounded-lg border border-amber-500/35 bg-amber-950/15 p-3 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-xs font-semibold text-amber-300 flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5" />
              <span>{t.goshaTitle}</span>
            </h4>
            <span className="text-[10.5px] font-mono text-amber-400">
              {GOSHA_PAID_ITEMS.length} Subscription Features · Strictly Separated
            </span>
          </div>
          <p className="text-[11px] text-slate-300">
            Per official DeltaRiver documentation and safety rules, GOSHA paid analytics (neural reversal zones,
            GOSHA Big Trades / Super Signal / Trend Hunter / Historical Server DOM download) remain excluded from
            execution without verified official DeltaRiver licensing.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5 text-[11px]">
            {GOSHA_PAID_ITEMS.map((item) => (
              <div
                key={item.id}
                className="px-2.5 py-1.5 rounded border border-amber-500/20 bg-[#0b101b] flex items-center justify-between gap-2"
              >
                <span className="text-slate-200 truncate">{item.featureName}</span>
                <span className="text-[10px] font-mono text-amber-400 shrink-0">LOCKED</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // 6. HELP CENTER & HOTKEY REFERENCE
  // =========================================================================
  return (
    <div className="rounded-lg border border-slate-800 bg-[#111622] p-3 space-y-3 text-xs">
      <div className="flex items-center justify-between pb-2 border-b border-slate-800">
        <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-1.5">
          <HelpCircle className="w-4 h-4 text-sky-400" />
          <span>DeltaRiver Native Order-Flow Help Center (v0.9.3.8)</span>
        </h3>
        <span className="text-[11px] font-mono text-emerald-400">
          Indicator-Free · Real-Time Live · GOSHA Unlocked
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
        <div className="p-2.5 rounded border border-slate-800 bg-[#0b101b] space-y-1.5">
          <div className="font-semibold text-slate-200">Keyboard Shortcuts &amp; Chart Controls</div>
          <ul className="space-y-1 text-slate-400 font-mono">
            <li>• <strong className="text-slate-200">Space</strong>: Add User Horizontal Level at crosshair</li>
            <li>• <strong className="text-slate-200">Backspace / Delete</strong>: Remove selected drawing</li>
            <li>• <strong className="text-slate-200">{hotkeys.selectLastObjectKey.toUpperCase()}</strong>: Select last drawn object</li>
            <li>• <strong className="text-slate-200">{hotkeys.screenshotKey.toUpperCase()}</strong>: Capture PNG chart screenshot</li>
            <li>• <strong className="text-slate-200">Shift + Drag / Wheel</strong>: Vertical-only resize / Y-axis zoom</li>
            <li>• <strong className="text-slate-200">Ctrl + Drag</strong>: Horizontal-only resize</li>
            <li>• <strong className="text-slate-200">Right Click</strong>: Chart Context Menu &amp; Indent Area actions</li>
          </ul>
        </div>

        <div className="p-2.5 rounded border border-slate-800 bg-[#0b101b] space-y-1.5">
          <div className="font-semibold text-slate-200 flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 text-emerald-400" />
            <span>Live Engine &amp; Safety Configuration</span>
          </div>
          <ul className="space-y-1 text-slate-400">
            <li>• Shadow Mode enforced: {String(DELTARIVER_SAFETY_LOCK.shadowModeEnforced)} (100% real-time live signals active)</li>
            <li>• GOSHA 18-param engine unlocked: {String(!DELTARIVER_SAFETY_LOCK.goshaSubscriptionRequired)}</li>
            <li>• Standalone Technical Indicators excluded inside DeltaRiver suite: {String(DELTARIVER_SAFETY_LOCK.standaloneIndicatorsExcluded)}</li>
            <li>• Frontend Telegram auto-send disabled: {String(DELTARIVER_SAFETY_LOCK.frontendTelegramAutoSendDisabled)} (handled solely by backend swift-function)</li>
            <li>• Existing ACSB production scanner strategy preserved 100% untouched</li>
          </ul>
        </div>
      </div>
    </div>
  );
};
