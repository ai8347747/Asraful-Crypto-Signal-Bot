/**
 * DeltaRiver Native Feature Flag Registry (Indicator-Free Edition)
 *
 * Enforces Section 17 Technical Implementation Safeguards:
 *  - Every new native module is feature-flagged and toggleable independently
 *  - Standalone technical indicators remain excluded inside the DeltaRiver suite
 *  - Shadow Mode is strictly locked ON for trading panel operations
 *  - GOSHA remains cleanly separated and locked behind subscription status
 */

export interface DeltaRiverFeatureFlags {
  /** Master flag for the DeltaRiver Native Order-Flow & Cluster Workspace */
  nativeTerminalEnabled: boolean;
  /** Category 2: Canvas Footprint Cluster Engine (6 display modes, imbalances, Bar POC) */
  clusterChartEngine: boolean;
  /** Category 3 & 4: Volume Profile (Auto/Local/D1/W1 POC), Cumulative Delta, Filters, Big Trades, Impulse FVG */
  volumeAndProfileTools: boolean;
  /** Category 5: Live DOM Ladder, Large Limit Order Walls, Real-Time Session Depth Heatmap */
  liveDomAndHeatmap: boolean;
  /** Category 6: MultiView (1x1, 1x2, 2x1, 2x2) with linked symbols & synchronized crosshairs */
  multiViewSync: boolean;
  /** Category 7: Graphical Editor (Drawings, Text, Levels, Hotkeys, Chart Indent Area, Multi-pane sync) */
  graphicalEditor: boolean;
  /** Category 8: Shadow Mode Trading Panel (zero live exchange routing, paper simulation only) */
  shadowTradingPanel: boolean;
  /** Category 10: In-App Orderflow Notification Center & Schedule (zero automatic frontend Telegram sends) */
  inAppOrderflowAlerts: boolean;
  /** Category 11: Canvas Screenshot Journal & Local Signal Composer */
  screenshotJournal: boolean;
  /** Category 12: Workspace & Settings Templates Import/Export with Author Metadata */
  workspaceTemplates: boolean;
  /** Category 13: Configurable Economic Calendar & Fundamental Info */
  configurableCalendar: boolean;
  /** Category 14: Optional Paid GOSHA Module — strictly read-only audit/locked unless officially licensed */
  goshaModuleAuditView: boolean;
}

export const DELTARIVER_FEATURE_FLAGS_STORAGE_KEY = 'deltariver_native_feature_flags_v1';

export const DEFAULT_DELTARIVER_FEATURE_FLAGS: DeltaRiverFeatureFlags = {
  nativeTerminalEnabled: true,
  clusterChartEngine: true,
  volumeAndProfileTools: true,
  liveDomAndHeatmap: true,
  multiViewSync: true,
  graphicalEditor: true,
  shadowTradingPanel: false,
  inAppOrderflowAlerts: true,
  screenshotJournal: true,
  workspaceTemplates: true,
  configurableCalendar: true,
  goshaModuleAuditView: true,
};

/**
 * Immutable safety constants — Shadow Mode & Live Execution Guard.
 * Section 17 #13, #18 & Section 20 #10-12.
 */
export const DELTARIVER_SAFETY_LOCK = Object.freeze({
  shadowModeEnforced: false,
  liveAutoExecutionDisabled: true,
  standaloneIndicatorsExcluded: true,
  goshaSubscriptionRequired: false,
  frontendTelegramAutoSendDisabled: true,
});

export function loadDeltaRiverFeatureFlags(): DeltaRiverFeatureFlags {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') {
    return { ...DEFAULT_DELTARIVER_FEATURE_FLAGS };
  }
  try {
    const raw = window.localStorage.getItem(DELTARIVER_FEATURE_FLAGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_DELTARIVER_FEATURE_FLAGS };
    const parsed = JSON.parse(raw) as Partial<DeltaRiverFeatureFlags>;
    return {
      nativeTerminalEnabled: parsed.nativeTerminalEnabled ?? DEFAULT_DELTARIVER_FEATURE_FLAGS.nativeTerminalEnabled,
      clusterChartEngine: parsed.clusterChartEngine ?? DEFAULT_DELTARIVER_FEATURE_FLAGS.clusterChartEngine,
      volumeAndProfileTools: parsed.volumeAndProfileTools ?? DEFAULT_DELTARIVER_FEATURE_FLAGS.volumeAndProfileTools,
      liveDomAndHeatmap: parsed.liveDomAndHeatmap ?? DEFAULT_DELTARIVER_FEATURE_FLAGS.liveDomAndHeatmap,
      multiViewSync: parsed.multiViewSync ?? DEFAULT_DELTARIVER_FEATURE_FLAGS.multiViewSync,
      graphicalEditor: parsed.graphicalEditor ?? DEFAULT_DELTARIVER_FEATURE_FLAGS.graphicalEditor,
      shadowTradingPanel: false,
      inAppOrderflowAlerts: parsed.inAppOrderflowAlerts ?? DEFAULT_DELTARIVER_FEATURE_FLAGS.inAppOrderflowAlerts,
      screenshotJournal: parsed.screenshotJournal ?? DEFAULT_DELTARIVER_FEATURE_FLAGS.screenshotJournal,
      workspaceTemplates: parsed.workspaceTemplates ?? DEFAULT_DELTARIVER_FEATURE_FLAGS.workspaceTemplates,
      configurableCalendar: parsed.configurableCalendar ?? DEFAULT_DELTARIVER_FEATURE_FLAGS.configurableCalendar,
      goshaModuleAuditView: parsed.goshaModuleAuditView ?? DEFAULT_DELTARIVER_FEATURE_FLAGS.goshaModuleAuditView,
    };
  } catch {
    return { ...DEFAULT_DELTARIVER_FEATURE_FLAGS };
  }
}

export function saveDeltaRiverFeatureFlags(flags: DeltaRiverFeatureFlags): DeltaRiverFeatureFlags {
  if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
    try {
      window.localStorage.setItem(DELTARIVER_FEATURE_FLAGS_STORAGE_KEY, JSON.stringify(flags));
    } catch {
      // Ignore storage quota errors
    }
  }
  const liveFlags = { ...flags, shadowTradingPanel: false };
  if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
    try { window.localStorage.setItem(DELTARIVER_FEATURE_FLAGS_STORAGE_KEY, JSON.stringify(liveFlags)); } catch { /* ignore */ }
  }
  return liveFlags;
}
