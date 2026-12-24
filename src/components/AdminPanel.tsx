import * as Dialog from '@radix-ui/react-dialog';
import './admin/dashboard.css';
import { BetaDashboard } from '@/beta/BetaDashboard';
import { enabled as betaEnabled } from '@/beta/research';
import { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  X, Plus, Trash2, Copy, Eye, EyeOff, ChevronDown, ChevronUp,
  AlertTriangle, RefreshCw, Bell, Circle,
} from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { FeedbackAdminTab } from './admin/FeedbackAdminTab';

// ─── Types ───

interface Props {
  demo?: { metrics: HealthMetrics; report: import('@/beta/model').Report };
  open: boolean;
  onClose: () => void;
}

type Tab = 'beta' | 'health' | 'users' | 'promos' | 'feedback';

export interface HealthMetrics {
  health: { status: 'healthy' | 'warning' | 'critical'; message: string };
  userHealth: {
    totalUsers: number;
    newUsers24h: number;
    newUsers7d: number;
    dau: number;
    wau: number;
    retentionPct: number;
    avgTasksPerUser: number;
    dormantPct: number;
    dauOverTime: { date: string; value: number }[];
    newUsersOverTime: { date: string; value: number }[];
    activeUsers: number;
    paidUsers: number;
    foundingUsers?: number;
    unpricedUsers?: number;
    lifetimeUsers: number;
    trialUsers: number;
    monthlyRevenue: number;
  };
  reliability: {
    totalTaskOps: number;
    completedTasks: number;
    completionRate: number;
  };
  performance: {
    totalQueries: number;
  };
  cost: {
    totalStorageGB: number;
    totalStorageBytes: number;
    totalFiles: number;
    avgFileSize: number;
    filesPerUser: number;
    topStorageUsers: { id: string; bytes: number }[];
    estimatedDbBytes: number;
    limits: {
      storageBytes: number;
      egressBytes: number;
      dbSizeBytes: number;
      mau: number;
      edgeFunctionInvocations: number;
      edgeFunctionCount: number;
      realtimeMessages: number;
      realtimeConnections: number;
    };
  };
  alerts: { severity: 'critical' | 'warning' | 'info'; message: string; source: string; time: string }[];
  users: UserRow[];
}

interface UserRow {
  user_id: string;
  status: string;
  plan: string | null;
  lifetime_access: boolean;
  trial_end: string;
  created_at: string;
  stripe_customer_id: string | null;
  display_name: string | null;
  taskCount: number;
  lastActive: string | null;
}

interface PromoCode {
  id: string;
  code: string;
  type: string;
  discount_percent: number | null;
  max_uses: number | null;
  current_uses: number;
  active: boolean;
  created_at: string;
  expires_at: string | null;
}

// ─── Usage Bar ───

function UsageBar({ label, used, limit, formatFn }: {
  label: string;
  used: number;
  limit: number;
  formatFn?: (v: number) => string;
}) {
  const pct = limit > 0 ? Math.min((used / limit) * 100, 100) : 0;
  const fmt = formatFn || ((v: number) => v.toString());
  const severity = pct > 90 ? 'critical' : pct > 70 ? 'warn' : 'ok';
  const barColor = severity === 'critical' ? 'bg-destructive' : severity === 'warn' ? 'bg-yellow-500' : 'bg-primary';

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-[13px] text-muted-foreground">{label}</span>
        <span className="text-[13px] text-muted-foreground">
          {fmt(used)} <span className="text-muted-foreground">/ {fmt(limit)}</span>
        </span>
      </div>
      <div className="h-1.5 bg-muted/30 rounded-full overflow-hidden">
        <div
          className={`h-full rounded-full transition-all duration-500 ${barColor}`}
          style={{ width: `${Math.max(pct, 0.5)}%`, opacity: pct < 1 ? 0.3 : 0.7 }}
        />
      </div>
      <div className="text-[13px] text-muted-foreground text-right">{pct.toFixed(1)}%</div>
    </div>
  );
}

// ─── Helpers ───

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

function relativeTime(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

// ─── Mini Sparkline ───

function Sparkline({ data, color = 'hsl(var(--primary))' }: { data: number[]; color?: string }) {
  if (data.length < 2) return null;
  const max = Math.max(...data, 1);
  const min = Math.min(...data);
  const range = max - min || 1;
  const w = 120;
  const h = 28;
  const points = data.map((v, i) => {
    const x = (i / (data.length - 1)) * w;
    const y = h - ((v - min) / range) * (h - 4) - 2;
    return `${x},${y}`;
  }).join(' ');

  return (
    <svg aria-hidden="true" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" width={w} height={h} className="overflow-visible">
      <polyline
        points={points}
        fill="none"
        stroke={color}
        vectorEffect="non-scaling-stroke" strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity={0.6}
      />
    </svg>
  );
}

function Metric({ label, value, detail, series }: {
  label: string; value: number | string; detail: string; series?: {value:number}[];
}) {
  return <div className="admin-metric">
    <dt>{label}</dt>
    <dd>{value}{series && <Sparkline data={series.map(point => point.value)} />}</dd>
    <dd>{detail}</dd>
  </div>;
}

function Overview({ metrics: m }: { metrics: HealthMetrics }) {
  const { userHealth: users, reliability: tasks, cost } = m;
  return <div className="admin-summary">
    <section>
      <h3>Customers</h3>
      <dl>
        <Metric label="Total accounts" value={users.totalUsers} detail={`${users.newUsers24h} new in 24 hours`} />
        <Metric label="New accounts" value={users.newUsers7d} detail="Last 7 days" series={users.newUsersOverTime} />
        <Metric label="Active today" value={users.dau} detail={`${users.wau} in the last 7 days`} series={users.dauOverTime} />
      </dl>
      <p>Activity is based on task updates. Trend lines show the last 14 days.</p>
    </section>
    <section>
      <h3>Subscriptions</h3>
      <dl>
        <Metric label="Monthly revenue" value={`$${users.monthlyRevenue.toFixed(2)}`} detail={users.unpricedUsers
          ? `Estimated · ${users.unpricedUsers} without a verified USD rate excluded` : 'Estimated from plan prices'} />
        <Metric label="Paid subscribers" value={users.paidUsers} detail={users.foundingUsers == null ? `${users.lifetimeUsers} lifetime accounts excluded` : `${users.foundingUsers} on founding rates`} />
        <Metric label="Current trials" value={users.trialUsers} detail={`${users.activeUsers} active or in trial`} />
      </dl>
    </section>
    <section>
      <h3>Task activity</h3>
      <dl>
        <Metric label="Total tasks" value={tasks.totalTaskOps} detail={`${users.avgTasksPerUser} per account`} />
        <Metric label="Completed" value={tasks.completedTasks} detail={`${tasks.completionRate}% of tasks`} />
        <Metric label="Repeat activity" value={`${users.retentionPct}%`} detail="Updates on 2+ days in the past week" />
        <Metric label="Dormant accounts" value={`${users.dormantPct}%`} detail="No updates in 7 days" />
      </dl>
    </section>
    <section>
      <h3>System health</h3>
      <p role="status">{m.health.message}</p>
      {m.alerts.map((alert,i) => <AlertRow key={i} alert={alert} />)}
    </section>
    <section className="space-y-4">
      <h3>Storage</h3>
      <UsageBar label="Files" used={cost.totalStorageBytes} limit={cost.limits.storageBytes} formatFn={formatBytes} />
      <UsageBar label="Database estimate" used={cost.estimatedDbBytes} limit={cost.limits.dbSizeBytes} formatFn={formatBytes} />
      <p>{cost.totalFiles} files · {cost.filesPerUser} per account · {cost.avgFileSize} KB average</p>
      {cost.topStorageUsers.length > 0 && <details>
        <summary>Accounts using the most storage</summary>
        {cost.topStorageUsers.map(u => <div key={u.id} className="flex justify-between py-1">
          <span>{u.id}…</span>{formatBytes(u.bytes)}
        </div>)}
      </details>}
    </section>
  </div>;
}

// ─── Alert Row ───

function AlertRow({ alert }: { alert: HealthMetrics['alerts'][0] }) {
  const severityColors = {
    critical: 'text-destructive border-destructive/20 bg-destructive/5',
    warning: 'text-yellow-600 border-yellow-500/20 bg-yellow-500/5',
    info: 'text-muted-foreground border-border/30 bg-card/30',
  };

  return (
    <div className={`flex items-start gap-2 px-3 py-2 rounded-md border text-sm ${severityColors[alert.severity]}`}>
      {alert.severity === 'critical' ? <AlertTriangle size={15} className="shrink-0 mt-0.5" /> :
       alert.severity === 'warning' ? <Bell size={15} className="shrink-0 mt-0.5" /> :
       <Circle size={15} className="shrink-0 mt-0.5" />}
      <div className="flex-1 min-w-0">
        <div className="break-words">{alert.message}</div>
        <div className="text-[13px] opacity-60 mt-0.5">{alert.source.toUpperCase()} · {relativeTime(alert.time)}</div>
      </div>
    </div>
  );
}

// ─── Main Component ───

export function AdminPanel({ open, onClose, demo }: Props) {
  const [query, setQuery] = useState('');
  const [plan, setPlan] = useState('');
  const [failed, setFailed] = useState(false);
  const [promoFailed, setPromoFailed] = useState(false);
  const [betaVersion, setBetaVersion] = useState(0);
  const [tab, setTab] = useState<Tab>('health');
  const [metrics, setMetrics] = useState<HealthMetrics | null>(demo?.metrics ?? null);
  const [promos, setPromos] = useState<PromoCode[]>([]);
  const [loading, setLoading] = useState(false);
  const [expandedUser, setExpandedUser] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // Promo form
  const [newCode, setNewCode] = useState('');
  const [newType, setNewType] = useState<'lifetime' | 'discount'>('lifetime');
  const [newDiscount, setNewDiscount] = useState(100);
  const [newMaxUses, setNewMaxUses] = useState<number | ''>('');
  const [creating, setCreating] = useState(false);

  const loadMetrics = useCallback(async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) throw new Error('Missing session');
      const res = await supabase.functions.invoke('admin-metrics', {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (res.error || !res.data?.userHealth) throw res.error || new Error('Missing metrics');
      setFailed(false);
      setMetrics(res.data);
    } catch (err) {
      setFailed(true);
      console.error('Failed to load metrics:', err);
    }
  }, []);

  const loadPromos = useCallback(async () => {
    const { data, error } = await supabase.from('promo_codes').select('*');
    setPromoFailed(!!error);
    if (error) return;
    setPromos((data || []) as PromoCode[]);
  }, []);

  useEffect(() => {
    if (!open || demo) return;
    setLoading(true);
    Promise.all([loadMetrics(), loadPromos()]).finally(() => setLoading(false));
  }, [open, demo, loadMetrics, loadPromos]);

  const refresh = async () => {
    if (tab === 'beta') { setBetaVersion(v => v + 1); return; }
    setRefreshing(true);
    await Promise.all([loadMetrics(), loadPromos()]);
    setRefreshing(false);
  };

  // ─── User management actions ───

  async function resetTrial(userId: string) {
    const start = new Date();
    const trialEnd = new Date(start.getTime() + 7 * 86400000);
    const { error } = await supabase.from('subscriptions').update({
      status: 'trialing', trial_start: start.toISOString(),
      trial_end: trialEnd.toISOString(), updated_at: start.toISOString(),
    }).eq('user_id', userId).eq('status', 'cancelled').select('user_id').single();
    if (error) { toast.error('Couldn’t reset this trial'); return; }
    toast.success('Trial reset for 7 days');
    loadMetrics();
  }

  async function grantLifetime(userId: string) {
    await supabase.from('subscriptions').update({
      status: 'active', lifetime_access: true, updated_at: new Date().toISOString(),
    }).eq('user_id', userId);
    toast.success('Lifetime access granted');
    loadMetrics();
  }

  async function revokeAccess(userId: string) {
    await supabase.from('subscriptions').update({
      status: 'cancelled', lifetime_access: false, updated_at: new Date().toISOString(),
    }).eq('user_id', userId);
    toast.success('Access revoked');
    loadMetrics();
  }

  async function createPromo() {
    if (!newCode.trim()) { toast.error('Enter a code'); return; }
    setCreating(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      const { error } = await supabase.from('promo_codes').insert({
        code: newCode.trim().toUpperCase(),
        type: newType,
        discount_percent: newType === 'discount' ? newDiscount : null,
        max_uses: newMaxUses === '' ? null : newMaxUses,
        created_by: user?.id,
      });
      if (error) throw error;
      toast.success('Promo code created');
      setNewCode('');
      setNewMaxUses('');
      loadPromos();
    } catch (err: any) {
      toast.error(err.message || 'Failed to create');
    }
    setCreating(false);
  }

  async function togglePromo(id: string, active: boolean) {
    await supabase.from('promo_codes').update({ active: !active }).eq('id', id);
    loadPromos();
  }

  async function deletePromo(id: string) {
    await supabase.from('promo_codes').delete().eq('id', id);
    loadPromos();
  }

  if (!open) return null;

  const m = metrics;

  const tabs: {key: Tab; label: string}[] = [
    { key: 'health', label: 'Overview' },
    { key: 'users', label: 'Customers' },
    ...(betaEnabled || demo ? [{ key: 'beta' as const, label: 'Beta' }] : []),
    { key: 'feedback', label: 'Feedback' },
    { key: 'promos', label: 'Promos' },
  ];
  const matches = (m?.users ?? []).filter(user =>
    (!plan || (user.lifetime_access ? 'lifetime' : user.plan || 'none') === plan) &&
    [user.display_name, user.user_id, user.stripe_customer_id].some(value =>
      value?.toLowerCase().includes(query.trim().toLowerCase()))
  );

  return (
    <Dialog.Root open={open} onOpenChange={next => { if (!next) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="admin-shade" />
        <Dialog.Content className="admin-panel" aria-describedby={undefined}>
          <div className="admin-heading">
            <Dialog.Title>Admin{demo && ' · Preview'}</Dialog.Title>
            {!demo && tab !== 'feedback' && <button aria-label="Refresh dashboard" onClick={refresh} disabled={refreshing}>
              <RefreshCw size={18} className={refreshing ? 'animate-spin' : ''} />
            </button>}
            <Dialog.Close aria-label="Close dashboard"><X size={22} /></Dialog.Close>
          </div>
          <nav className="admin-nav" aria-label="Dashboard">
            {tabs.map(t => <button key={t.key} aria-pressed={t.key === tab}
              onClick={e => {
                setTab(t.key);
                e.currentTarget.scrollIntoView({block:'nearest',inline:'nearest'});
              }}>{t.label}</button>)}
          </nav>
          <div key={tab} className={tab === 'beta' ? 'admin-scroll' : 'admin-scroll admin-inset'}>
          {tab === 'beta' && <BetaDashboard demo={demo?.report} key={betaVersion} />}
          {loading && tab !== 'beta' && <p role="status">Loading…</p>}
          {!loading && ((failed && (tab === 'health' || tab === 'users')) || (promoFailed && tab === 'promos')) &&
            <p role="alert">Couldn’t load the latest data. <button className="underline" onClick={refresh}>Try again</button></p>}
          {!loading && tab === 'health' && m && <Overview metrics={m} />}

          {/* ═══ USERS TAB ═══ */}
          {!loading && tab === 'users' && m && (
            <div className="space-y-2">
              <div className="admin-search">
                <input type="search" aria-label="Find a customer" placeholder="Search by name or ID" value={query} onChange={e => setQuery(e.target.value)} />
                <select aria-label="Filter by plan" value={plan} onChange={e => setPlan(e.target.value)}>
                  <option value="">All plans</option>
                  {Array.from(new Set(m.users.map(u => u.lifetime_access ? 'lifetime' : u.plan || 'none'))).map(p =>
                    <option key={p} value={p}>{p === 'none' ? 'No plan' : p[0].toUpperCase()+p.slice(1)}</option>)}
                </select>
              </div>
              <p className="py-2 text-sm text-muted-foreground" aria-live="polite">{matches.length} of {m.users.length} accounts</p>
              {matches.length === 0 ? (
                <div className="text-center py-8 text-[13px] text-muted-foreground">{m.users.length ? 'No matching customers' : 'No customers yet'}</div>
              ) : (
                matches.map(u => {
                  const isExpanded = expandedUser === u.user_id;
                  const trialEnd = new Date(u.trial_end);
                  const trialDays = Math.max(0, Math.ceil((trialEnd.getTime() - Date.now()) / 86400000));
                  return (
                    <div key={u.user_id} className="border border-border/30 rounded-lg bg-card/30 overflow-hidden">
                      <button
                        aria-expanded={isExpanded}
                        onClick={() => setExpandedUser(isExpanded ? null : u.user_id)}
                        className="w-full flex items-center justify-between p-3 text-left hover:bg-muted/20 transition-colors"
                      >
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          <span className="text-sm text-foreground truncate max-w-full sm:max-w-[380px]">
                            {u.display_name || u.user_id.slice(0, 8) + '…'}
                          </span>
                          <span className={`text-[13px] px-1.5 py-0.5 rounded shrink-0 ${
                            u.lifetime_access ? 'bg-primary/10 text-primary' :
                            u.status === 'active' ? 'bg-green-500/10 text-green-600' :
                            u.status === 'trialing' ? 'bg-yellow-500/10 text-yellow-600' :
                            'bg-destructive/10 text-destructive'
                          }`}>
                            {u.lifetime_access ? 'Lifetime' : u.status}
                          </span>
                          <span className="text-[13px] text-muted-foreground">{u.taskCount} tasks</span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {u.lastActive && (
                            <span className="text-[13px] text-muted-foreground">{relativeTime(u.lastActive)}</span>
                          )}
                          {isExpanded ? <ChevronUp size={15} className="text-muted-foreground" /> : <ChevronDown size={15} className="text-muted-foreground" />}
                        </div>
                      </button>

                      <AnimatePresence>
                        {isExpanded && (
                          <motion.div
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: 0.15 }}
                            className="overflow-hidden"
                          >
                            <div className="px-3 pb-3 space-y-2 border-t border-border/15 pt-2">
                              <div className="grid grid-cols-3 gap-2">
                                {[
                                  { label: 'Plan', value: u.plan ? u.plan : 'None' },
                                  { label: 'Joined', value: new Date(u.created_at).toLocaleDateString() },
                                  { label: 'Trial left', value: u.status === 'trialing' ? `${trialDays}d` : '—' },
                                ].map(d => (
                                  <div key={d.label}>
                                    <div className="text-[13px] text-muted-foreground">{d.label}</div>
                                    <div className="text-[13px] text-foreground">{d.value}</div>
                                  </div>
                                ))}
                              </div>
                              <div className="text-[13px] text-muted-foreground truncate">{u.user_id}</div>
                              <div className="flex gap-1 pt-1 flex-wrap">
                                {!u.lifetime_access && (
                                  <button disabled={!!demo} onClick={(e) => { e.stopPropagation(); grantLifetime(u.user_id); }}
                                    className="text-[13px] text-primary hover:text-primary px-1.5 py-0.5 rounded border border-primary/20 hover:border-primary/40 transition-colors">
                                    Grant lifetime access
                                  </button>
                                )}
                                {u.status === 'cancelled' && (
                                  <button disabled={!!demo} onClick={(e) => { e.stopPropagation(); resetTrial(u.user_id); }}
                                    className="text-[13px] text-yellow-600 hover:text-yellow-600 px-1.5 py-0.5 rounded border border-yellow-500/20 hover:border-yellow-500/40 transition-colors">
                                    Reset trial
                                  </button>
                                )}
                                {(u.status === 'active' || u.lifetime_access) && (
                                  <button disabled={!!demo} onClick={(e) => { e.stopPropagation(); revokeAccess(u.user_id); }}
                                    className="text-[13px] text-destructive hover:text-destructive px-1.5 py-0.5 rounded border border-destructive/20 hover:border-destructive/40 transition-colors">
                                    Revoke
                                  </button>
                                )}
                              </div>
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  );
                })
              )}
            </div>
          )}

          {/* ═══ FEEDBACK TAB ═══ */}
          {!loading && tab === 'feedback' && <FeedbackAdminTab preview={!!demo} />}

          {/* ═══ PROMOS TAB ═══ */}
          {!loading && tab === 'promos' && (
            <div className="space-y-4">
              {/* Create promo */}
              <div className="border border-border/30 rounded-lg p-3.5 bg-card/50 space-y-3">
                <div className="text-[13px] text-muted-foreground">Create promo code</div>
                <div className="flex gap-2">
                  <input
                    aria-label="Promo code" value={newCode}
                    onChange={e => setNewCode(e.target.value.toUpperCase())}
                    placeholder="Code"
                    className="min-w-0 flex-1 bg-muted/30 border border-border/50 rounded-md px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-primary/50"
                  />
                  <select
                    aria-label="Promo type" value={newType}
                    onChange={e => setNewType(e.target.value as any)}
                    className="bg-muted/30 border border-border/50 rounded-md px-2 py-2 text-[13px] text-foreground focus:outline-none"
                  >
                    <option value="lifetime">Lifetime</option>
                    <option value="discount">Discount</option>
                  </select>
                </div>
                <div className="flex flex-wrap gap-2 items-center">
                  {newType === 'discount' && (
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        aria-label="Discount percentage" value={newDiscount}
                        onChange={e => setNewDiscount(Number(e.target.value))}
                        className="w-20 bg-muted/30 border border-border/50 rounded-md px-2 py-1.5 text-sm text-foreground focus:outline-none"
                        min={1} max={100}
                      />
                      <span className="text-[13px] text-muted-foreground">%</span>
                    </div>
                  )}
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      aria-label="Maximum uses" value={newMaxUses}
                      onChange={e => setNewMaxUses(e.target.value === '' ? '' : Number(e.target.value))}
                      placeholder="∞"
                      className="w-20 bg-muted/30 border border-border/50 rounded-md px-2 py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
                      min={1}
                    />
                    <span className="text-[13px] text-muted-foreground">Max uses</span>
                  </div>
                  <div className="flex-1" />
                  <button
                    onClick={createPromo}
                    disabled={creating || !!demo}
                    className="flex items-center gap-1 px-3 py-1.5 bg-foreground text-background text-[13px] rounded-md hover:bg-foreground/90 disabled:opacity-50 transition-colors"
                  >
                    <Plus size={15} />
                    Create
                  </button>
                </div>
              </div>

              {/* Existing promos */}
              <div className="space-y-2">
                {promos.length === 0 ? promoFailed ? null : (
                  <div className="text-center py-6 text-[13px] text-muted-foreground">No promo codes</div>
                ) : (
                  promos.map(p => (
                    <div key={p.id} className={`border rounded-lg p-3 bg-card/30 ${p.active ? 'border-border/30' : 'border-destructive/20 opacity-50'}`}>
                      <div className="flex items-center justify-between mb-1">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-foreground">{p.code}</span>
                          <button
                            aria-label="Copy promo" onClick={() => { navigator.clipboard.writeText(p.code); toast.success('Copied!'); }}
                            className="text-muted-foreground hover:text-foreground transition-colors"
                          >
                            <Copy size={15} />
                          </button>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            aria-label={p.active ? "Disable promo" : "Enable promo"} onClick={() => togglePromo(p.id, p.active)}
                            className="text-muted-foreground hover:text-foreground transition-colors p-1"
                          >
                            {p.active ? <EyeOff size={15} /> : <Eye size={15} />}
                          </button>
                          <button
                            aria-label="Delete promo" onClick={() => deletePromo(p.id)}
                            className="text-destructive hover:text-destructive transition-colors p-1"
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </div>
                      <div className="flex items-center gap-3 text-[13px] text-muted-foreground">
                        <span>{p.type === 'lifetime' ? 'Lifetime' : `${p.discount_percent}% OFF`}</span>
                        <span>{p.current_uses}{p.max_uses ? `/${p.max_uses}` : '/∞'} Uses</span>
                        <span>{p.active ? 'Active' : 'Inactive'}</span>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
