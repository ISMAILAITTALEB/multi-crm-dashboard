import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, setToken, getToken, wsPath } from './api.js';

const STAGES = ['lead', 'qualified', 'proposal', 'negotiation', 'won', 'lost'];
const label = (s) => String(s || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const money = (n) => new Intl.NumberFormat('en-US', {
  style: 'currency', currency: 'USD', maximumFractionDigits: 0,
}).format(Number(n || 0));
const fmtDate = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString(
  undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '—');
const initials = (name) => String(name || '?').split(/\s+/).slice(0, 2)
  .map((p) => p[0]?.toUpperCase()).join('');

const ENTITY_CONFIG = {
  contacts: {
    title: 'Contact', singular: 'contact',
    fields: [
      ['first_name', 'First name', 'text', true], ['last_name', 'Last name'],
      ['email', 'Email', 'email'], ['phone', 'Phone'], ['title', 'Job title'],
      ['status', 'Status', 'select', false, ['lead', 'active', 'customer', 'churned']],
      ['company_id', 'Company', 'company'], ['notes', 'Notes', 'textarea'],
    ],
  },
  companies: {
    title: 'Company', singular: 'company',
    fields: [
      ['name', 'Company name', 'text', true], ['industry', 'Industry'],
      ['website', 'Website'], ['size', 'Size (e.g. 11-50)'], ['location', 'Location'],
      ['notes', 'Notes', 'textarea'],
    ],
  },
  deals: {
    title: 'Deal', singular: 'deal',
    fields: [
      ['title', 'Deal title', 'text', true], ['value', 'Value (USD)', 'number'],
      ['stage', 'Stage', 'select', false, STAGES],
      ['company_id', 'Company', 'company'], ['contact_id', 'Contact', 'contact'],
      ['close_date', 'Close date', 'date'], ['notes', 'Notes', 'textarea'],
    ],
  },
  tasks: {
    title: 'Task', singular: 'task',
    fields: [
      ['title', 'Task title', 'text', true],
      ['status', 'Status', 'select', false, ['todo', 'in_progress', 'done']],
      ['priority', 'Priority', 'select', false, ['low', 'medium', 'high']],
      ['due_date', 'Due date', 'date'], ['description', 'Description', 'textarea'],
    ],
  },
  activities: {
    title: 'Activity', singular: 'activity',
    fields: [
      ['subject', 'Subject', 'text', true],
      ['type', 'Type', 'select', false, ['note', 'call', 'email', 'meeting', 'demo']],
      ['notes', 'Notes', 'textarea'],
    ],
  },
};

export default function App() {
  const [user, setUser] = useState(null);
  const [booting, setBooting] = useState(true);
  const [workspaces, setWorkspaces] = useState([]);
  const [workspaceId, setWorkspaceId] = useState(localStorage.getItem('crm_workspace') || '');
  const [view, setView] = useState('overview');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [modal, setModal] = useState(null); // { entity, item }
  const [notice, setNotice] = useState('');

  const flash = (msg) => { setNotice(msg); setTimeout(() => setNotice(''), 3200); };

  const loadWorkspaces = useCallback(async (preferredId) => {
    const { workspaces: list } = await api('/api/workspaces');
    setWorkspaces(list);
    const chosen = list.find((w) => w.id === (preferredId || workspaceId)) || list[0];
    if (chosen) {
      setWorkspaceId(chosen.id);
      localStorage.setItem('crm_workspace', chosen.id);
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadData = useCallback(async (wsId) => {
    if (!wsId) return;
    setLoading(true);
    setError('');
    try {
      const [dashboard, contacts, companies, deals, tasks, activities] = await Promise.all([
        api(wsPath(wsId, '/dashboard')),
        api(wsPath(wsId, '/contacts')),
        api(wsPath(wsId, '/companies')),
        api(wsPath(wsId, '/deals')),
        api(wsPath(wsId, '/tasks')),
        api(wsPath(wsId, '/activities')),
      ]);
      setData({
        dashboard, contacts: contacts.contacts, companies: companies.companies,
        deals: deals.deals, tasks: tasks.tasks, activities: activities.activities,
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    (async () => {
      if (!getToken()) { setBooting(false); return; }
      try {
        const { user: me } = await api('/api/auth/me');
        setUser(me);
        await loadWorkspaces();
      } catch {
        setToken(null);
      } finally {
        setBooting(false);
      }
    })();
  }, [loadWorkspaces]);

  useEffect(() => { if (user && workspaceId) loadData(workspaceId); }, [user, workspaceId, loadData]);
  useEffect(() => { setQuery(''); setFilter('all'); }, [view, workspaceId]);

  const onAuthed = async (payload) => {
    setToken(payload.token);
    setUser(payload.user);
    await loadWorkspaces(payload.workspace?.id);
  };

  const logout = () => {
    setToken(null);
    localStorage.removeItem('crm_workspace');
    setUser(null); setData(null); setWorkspaces([]); setWorkspaceId('');
  };

  const switchWorkspace = (id) => {
    setWorkspaceId(id);
    localStorage.setItem('crm_workspace', id);
  };

  const createWorkspace = async () => {
    const name = window.prompt('Name your new workspace');
    if (!name?.trim()) return;
    try {
      const { workspace } = await api('/api/workspaces', { method: 'POST', body: { name: name.trim() } });
      await loadWorkspaces(workspace.id);
      flash(`Workspace “${workspace.name}” created`);
    } catch (err) { setError(err.message); }
  };

  const saveEntity = async (entity, item, values) => {
    const cfg = ENTITY_CONFIG[entity];
    if (item?.id) {
      await api(wsPath(workspaceId, `/${entity}/${item.id}`), { method: 'PUT', body: values });
      flash(`${cfg.title} updated`);
    } else {
      await api(wsPath(workspaceId, `/${entity}`), { method: 'POST', body: values });
      flash(`${cfg.title} created`);
    }
    setModal(null);
    await loadData(workspaceId);
  };

  const deleteEntity = async (entity, item) => {
    const name = item.title || item.subject || item.name
      || `${item.first_name || ''} ${item.last_name || ''}`.trim();
    if (!window.confirm(`Delete “${name}”? This cannot be undone.`)) return;
    try {
      await api(wsPath(workspaceId, `/${entity}/${item.id}`), { method: 'DELETE' });
      flash('Deleted');
      await loadData(workspaceId);
    } catch (err) { setError(err.message); }
  };

  const patch = async (entity, item, values) => {
    try {
      await api(wsPath(workspaceId, `/${entity}/${item.id}`), { method: 'PUT', body: values });
      await loadData(workspaceId);
    } catch (err) { setError(err.message); }
  };

  if (booting) return <div className="boot">Loading your pipeline…</div>;
  if (!user) return <AuthScreen onAuthed={onAuthed} />;

  const workspace = workspaces.find((w) => w.id === workspaceId);
  const nav = [
    ['overview', 'Overview', '01'], ['contacts', 'Contacts', '02'],
    ['companies', 'Companies', '03'], ['deals', 'Deals', '04'],
    ['tasks', 'Tasks', '05'], ['activities', 'Activities', '06'],
  ];

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand"><span className="brand-mark">P</span> Pipeline CRM</div>
        <label className="ws-label" htmlFor="workspace-select">Workspace</label>
        <div className="ws-row">
          <select id="workspace-select" value={workspaceId}
            onChange={(e) => switchWorkspace(e.target.value)}>
            {workspaces.map((w) => (
              <option key={w.id} value={w.id}>{w.name} ({w.role})</option>
            ))}
          </select>
          <button className="icon-btn" title="Create workspace" onClick={createWorkspace}>+</button>
        </div>
        <nav>
          {nav.map(([key, text, icon]) => (
            <button key={key} className={view === key ? 'nav active' : 'nav'}
              onClick={() => setView(key)}>
              <span aria-hidden>{icon}</span> {text}
              {key === 'tasks' && data?.dashboard?.stats?.overdue_tasks > 0 && (
                <em className="nav-badge">{data.dashboard.stats.overdue_tasks}</em>
              )}
            </button>
          ))}
        </nav>
        <div className="sidebar-foot">
          <div className="avatar">{initials(user.name)}</div>
          <div className="who"><strong>{user.name}</strong><small>{user.email}</small></div>
          <button className="ghost-light" onClick={logout}>Log out</button>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div>
            <p className="eyebrow">{String(nav.findIndex(([k]) => k === view) + 1).padStart(2, '0')} — Pipeline CRM</p>
            <h1>{label(view)}<em>.</em></h1>
            <p>{workspace ? `${workspace.name} · ${workspace.member_count || 1} member${(workspace.member_count || 1) > 1 ? 's' : ''} · your role: ${workspace.role}` : 'No workspace selected'}</p>
          </div>
          {view !== 'overview' && (
            <button className="primary" onClick={() => setModal({ entity: view, item: null })}>
              + New {ENTITY_CONFIG[view].singular}
            </button>
          )}
        </header>

        {notice && <div className="notice" role="status">{notice}</div>}
        {error && (
          <div className="error-box" role="alert">
            <span>{error}</span>
            <button onClick={() => loadData(workspaceId)}>Retry</button>
          </div>
        )}

        {loading && !data && <div className="state">Loading workspace data…</div>}
        {!loading && !data && !error && (
          <div className="state">Create a workspace to get started.</div>
        )}

        {data && view === 'overview' && (
          <Overview data={data} go={setView} onNew={(entity) => setModal({ entity, item: null })} />
        )}
        {data && view !== 'overview' && (
          <>
            <div className="toolbar">
              <input type="search" placeholder={`Search ${view}…`} value={query}
                onChange={(e) => setQuery(e.target.value)} aria-label={`Search ${view}`} />
              {view === 'contacts' && (
                <FilterSelect value={filter} onChange={setFilter}
                  options={['all', 'lead', 'active', 'customer', 'churned']} />
              )}
              {view === 'deals' && (
                <FilterSelect value={filter} onChange={setFilter} options={['all', ...STAGES]} />
              )}
              {view === 'tasks' && (
                <FilterSelect value={filter} onChange={setFilter}
                  options={['all', 'todo', 'in_progress', 'done']} />
              )}
              {loading && <span className="muted">Refreshing…</span>}
            </div>
            {view === 'contacts' && (
              <Contacts rows={filterRows(data.contacts, query, filter, 'status')}
                onEdit={(item) => setModal({ entity: 'contacts', item })}
                onDelete={(item) => deleteEntity('contacts', item)} />
            )}
            {view === 'companies' && (
              <Companies rows={filterRows(data.companies, query, 'all')}
                contacts={data.contacts} deals={data.deals}
                onEdit={(item) => setModal({ entity: 'companies', item })}
                onDelete={(item) => deleteEntity('companies', item)} />
            )}
            {view === 'deals' && (
              <Deals rows={filterRows(data.deals, query, filter, 'stage')}
                onEdit={(item) => setModal({ entity: 'deals', item })}
                onDelete={(item) => deleteEntity('deals', item)}
                onStage={(item, stage) => patch('deals', item, { stage })} />
            )}
            {view === 'tasks' && (
              <Tasks rows={filterRows(data.tasks, query, filter, 'status')}
                onEdit={(item) => setModal({ entity: 'tasks', item })}
                onDelete={(item) => deleteEntity('tasks', item)}
                onToggle={(item) => patch('tasks', item,
                  { status: item.status === 'done' ? 'todo' : 'done' })} />
            )}
            {view === 'activities' && (
              <Activities rows={filterRows(data.activities, query, 'all')}
                onDelete={(item) => deleteEntity('activities', item)} />
            )}
          </>
        )}
      </main>

      {modal && (
        <EntityModal entity={modal.entity} item={modal.item} data={data}
          onClose={() => setModal(null)}
          onSave={(values) => saveEntity(modal.entity, modal.item, values)} />
      )}
    </div>
  );
}

function filterRows(rows, query, filter, filterKey) {
  const q = query.trim().toLowerCase();
  return rows.filter((row) => {
    if (filterKey && filter !== 'all' && row[filterKey] !== filter) return false;
    if (!q) return true;
    return Object.values(row).some((v) => v != null && String(v).toLowerCase().includes(q));
  });
}

function FilterSelect({ value, onChange, options }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Filter">
      {options.map((o) => <option key={o} value={o}>{o === 'all' ? 'All' : label(o)}</option>)}
    </select>
  );
}

function AuthScreen({ onAuthed }) {
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ name: '', email: '', password: '', workspaceName: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const payload = mode === 'login'
        ? await api('/api/auth/login', { method: 'POST', body: { email: form.email, password: form.password } })
        : await api('/api/auth/register', { method: 'POST', body: form });
      await onAuthed(payload);
    } catch (err) {
      setError(err.message);
    } finally { setBusy(false); }
  };

  return (
    <div className="auth">
      <section className="auth-hero">
        <div className="brand light"><span className="brand-mark">P</span> Pipeline CRM</div>
        <h1>Every relationship, <em>deal</em> and follow-up — in one workspace.</h1>
        <p>Multi-user, multi-workspace CRM with a live pipeline, tasks and activity history.
          Create a workspace for your team, or explore the seeded demo.</p>
        <ul>
          <li>Kanban deal pipeline with stage values</li>
          <li>Contacts and companies, scoped per workspace</li>
          <li>Tasks with priorities, due dates and overdue alerts</li>
        </ul>
        <div className="marquee" aria-hidden="true">
          <div className="marquee-track">
            {[0, 1].map((copy) => (
              <span key={copy}>Contacts <i>✳</i> <em>Companies</em> <i>✳</i> Deals <i>✳</i> <em>Tasks</em> <i>✳</i> Activities <i>✳</i> <em>Pipeline</em> <i>✳</i>{' '}</span>
            ))}
          </div>
        </div>
      </section>
      <section className="auth-card">
        <div className="tabs" role="tablist">
          <button className={mode === 'login' ? 'tab active' : 'tab'} onClick={() => setMode('login')}>Log in</button>
          <button className={mode === 'register' ? 'tab active' : 'tab'} onClick={() => setMode('register')}>Create account</button>
        </div>
        <form onSubmit={submit}>
          {mode === 'register' && (
            <>
              <label>Your name<input required value={form.name} onChange={set('name')} autoComplete="name" /></label>
              <label>Workspace name <span className="muted">(optional)</span>
                <input value={form.workspaceName} onChange={set('workspaceName')} placeholder="e.g. Acme Sales" /></label>
            </>
          )}
          <label>Email<input required type="email" value={form.email} onChange={set('email')} autoComplete="email" /></label>
          <label>Password<input required type="password" value={form.password} onChange={set('password')}
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={mode === 'register' ? 8 : undefined} /></label>
          {error && <div className="error-box" role="alert">{error}</div>}
          <button className="primary wide" disabled={busy}>
            {busy ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Create account & workspace'}
          </button>
        </form>
        <div className="demo-hint">
          <strong>Seeded demo account</strong> (local/demo only, created by <code>npm run seed</code>)<br />
          demo@crm.local · Demo1234!
          <button className="link" onClick={() => {
            setMode('login');
            setForm({ ...form, email: 'demo@crm.local', password: 'Demo1234!' });
          }}>Fill demo login</button>
        </div>
      </section>
    </div>
  );
}

function Overview({ data, go, onNew }) {
  const { stats, dealsByStage, tasksByStatus, recentActivities } = data.dashboard;
  const maxStageValue = Math.max(1, ...dealsByStage.map((s) => s.value));
  const totalTasks = tasksByStatus.reduce((a, t) => a + t.count, 0);
  const doneTasks = tasksByStatus.find((t) => t.status === 'done')?.count || 0;
  const donePct = totalTasks ? Math.round((doneTasks / totalTasks) * 100) : 0;
  const topDeals = [...data.deals]
    .filter((d) => !['won', 'lost'].includes(d.stage))
    .sort((a, b) => Number(b.value) - Number(a.value)).slice(0, 5);

  const cards = [
    ['Open pipeline', money(stats.pipeline_value), `${stats.deals} deals total`, 'deals'],
    ['Won revenue', money(stats.won_value), 'closed-won deals', 'deals'],
    ['Contacts', stats.contacts, `${stats.companies} companies`, 'contacts'],
    ['Open tasks', stats.open_tasks,
      stats.overdue_tasks ? `${stats.overdue_tasks} overdue` : 'nothing overdue', 'tasks'],
  ];

  return (
    <>
      <section className="stat-grid">
        {cards.map(([title, value, sub, target]) => (
          <button key={title} className="stat-card" onClick={() => go(target)}>
            <span>{title}</span><strong>{value}</strong><small>{sub}</small>
          </button>
        ))}
      </section>

      <section className="panel-grid">
        <div className="panel">
          <div className="panel-head"><h2>Pipeline by stage</h2>
            <button className="link" onClick={() => go('deals')}>Open pipeline →</button></div>
          {dealsByStage.every((s) => s.count === 0)
            ? <Empty text="No deals yet." action="Create your first deal" onAction={() => onNew('deals')} />
            : dealsByStage.map((s) => (
              <div className="bar-row" key={s.stage}>
                <span>{label(s.stage)}</span>
                <div className="bar-track">
                  <div className={`bar stage-${s.stage}`}
                    style={{ width: `${Math.max(2, (s.value / maxStageValue) * 100)}%` }} />
                </div>
                <strong>{money(s.value)}</strong><small>{s.count}</small>
              </div>
            ))}
        </div>

        <div className="panel">
          <div className="panel-head"><h2>Task completion</h2>
            <button className="link" onClick={() => go('tasks')}>View tasks →</button></div>
          <div className="donut-wrap">
            <svg viewBox="0 0 120 120" className="donut" role="img"
              aria-label={`${donePct}% of tasks done`}>
              <circle cx="60" cy="60" r="48" className="donut-bg" />
              <circle cx="60" cy="60" r="48" className="donut-fg"
                strokeDasharray={`${(donePct / 100) * 301.6} 301.6`} />
              <text x="60" y="66" textAnchor="middle">{donePct}%</text>
            </svg>
            <ul className="legend">
              {tasksByStatus.map((t) => (
                <li key={t.status}><span className={`dot status-${t.status}`} />
                  {label(t.status)} — {t.count}</li>
              ))}
              <li className="muted">{stats.overdue_tasks} overdue</li>
            </ul>
          </div>
        </div>

        <div className="panel">
          <div className="panel-head"><h2>Top open deals</h2>
            <button className="link" onClick={() => onNew('deals')}>+ Deal</button></div>
          {topDeals.length === 0
            ? <Empty text="No open deals." action="Create a deal" onAction={() => onNew('deals')} />
            : topDeals.map((d) => (
              <div className="list-row" key={d.id}>
                <div><strong>{d.title}</strong>
                  <small>{d.company_name || 'No company'} · closes {fmtDate(d.close_date)}</small></div>
                <div className="row-end"><strong>{money(d.value)}</strong>
                  <span className={`badge stage-${d.stage}`}>{label(d.stage)}</span></div>
              </div>
            ))}
        </div>

        <div className="panel">
          <div className="panel-head"><h2>Recent activity</h2>
            <button className="link" onClick={() => onNew('activities')}>+ Log activity</button></div>
          {recentActivities.length === 0
            ? <Empty text="Nothing logged yet." action="Log an activity" onAction={() => onNew('activities')} />
            : recentActivities.map((a) => (
              <div className="list-row" key={a.id}>
                <span className="activity-icon">{label(a.type)[0]}</span>
                <div><strong>{a.subject}</strong>
                  <small>{label(a.type)} · {a.created_by_name || 'Someone'} · {fmtDate(a.created_at)}</small></div>
              </div>
            ))}
        </div>
      </section>
    </>
  );
}

function Empty({ text, action, onAction }) {
  return (
    <div className="empty">
      <p>{text}</p>
      {action && <button className="secondary" onClick={onAction}>{action}</button>}
    </div>
  );
}

function RowActions({ onEdit, onDelete }) {
  return (
    <span className="row-actions">
      {onEdit && <button className="link" onClick={onEdit}>Edit</button>}
      <button className="link danger" onClick={onDelete}>Delete</button>
    </span>
  );
}

function Contacts({ rows, onEdit, onDelete }) {
  if (!rows.length) return <Empty text="No contacts match. Add your first contact with “+ New contact”." />;
  return (
    <div className="table-wrap"><table>
      <thead><tr><th>Name</th><th>Company</th><th>Title</th><th>Email</th><th>Status</th><th /></tr></thead>
      <tbody>{rows.map((c) => (
        <tr key={c.id}>
          <td><span className="avatar small">{initials(`${c.first_name} ${c.last_name || ''}`)}</span>
            <strong>{c.first_name} {c.last_name || ''}</strong></td>
          <td>{c.company_name || '—'}</td><td>{c.title || '—'}</td>
          <td>{c.email ? <a href={`mailto:${c.email}`}>{c.email}</a> : '—'}</td>
          <td><span className={`badge status-${c.status}`}>{label(c.status)}</span></td>
          <td><RowActions onEdit={() => onEdit(c)} onDelete={() => onDelete(c)} /></td>
        </tr>
      ))}</tbody>
    </table></div>
  );
}

function Companies({ rows, contacts, deals, onEdit, onDelete }) {
  if (!rows.length) return <Empty text="No companies match. Add one with “+ New company”." />;
  return (
    <section className="card-grid">
      {rows.map((co) => {
        const people = contacts.filter((c) => c.company_id === co.id).length;
        const open = deals.filter((d) => d.company_id === co.id && !['won', 'lost'].includes(d.stage));
        return (
          <article className="card" key={co.id}>
            <div className="card-head">
              <span className="avatar">{initials(co.name)}</span>
              <div><strong>{co.name}</strong><small>{co.industry || 'Industry not set'}</small></div>
            </div>
            <p className="muted">{[co.location, co.size && `${co.size} employees`].filter(Boolean).join(' · ') || 'No details yet'}</p>
            {co.website && <a href={co.website} target="_blank" rel="noreferrer">{co.website}</a>}
            <div className="card-meta">
              <span>{people} contact{people === 1 ? '' : 's'}</span>
              <span>{open.length} open deal{open.length === 1 ? '' : 's'} · {money(open.reduce((a, d) => a + Number(d.value), 0))}</span>
            </div>
            <RowActions onEdit={() => onEdit(co)} onDelete={() => onDelete(co)} />
          </article>
        );
      })}
    </section>
  );
}

function Deals({ rows, onEdit, onDelete, onStage }) {
  if (!rows.length) return <Empty text="No deals match. Create one with “+ New deal”." />;
  return (
    <section className="kanban">
      {STAGES.map((stage) => {
        const col = rows.filter((d) => d.stage === stage);
        return (
          <div className="kanban-col" key={stage}>
            <header><span className={`badge stage-${stage}`}>{label(stage)}</span>
              <small>{col.length} · {money(col.reduce((a, d) => a + Number(d.value), 0))}</small></header>
            {col.length === 0 && <p className="muted small">No deals</p>}
            {col.map((d) => (
              <article className="deal-card" key={d.id}>
                <strong>{d.title}</strong>
                <small>{d.company_name || 'No company'}{d.contact_name ? ` · ${d.contact_name}` : ''}</small>
                <div className="deal-meta"><strong>{money(d.value)}</strong>
                  <small>closes {fmtDate(d.close_date)}</small></div>
                <label className="sr-only" htmlFor={`stage-${d.id}`}>Move deal stage</label>
                <select id={`stage-${d.id}`} value={d.stage}
                  onChange={(e) => onStage(d, e.target.value)}>
                  {STAGES.map((s) => <option key={s} value={s}>{label(s)}</option>)}
                </select>
                <RowActions onEdit={() => onEdit(d)} onDelete={() => onDelete(d)} />
              </article>
            ))}
          </div>
        );
      })}
    </section>
  );
}

function Tasks({ rows, onEdit, onDelete, onToggle }) {
  if (!rows.length) return <Empty text="No tasks match. Add one with “+ New task”." />;
  const today = new Date().toISOString().slice(0, 10);
  return (
    <section className="panel">
      {rows.map((t) => {
        const overdue = t.status !== 'done' && t.due_date && String(t.due_date).slice(0, 10) < today;
        return (
          <div className={`task-row ${t.status === 'done' ? 'done' : ''}`} key={t.id}>
            <input type="checkbox" checked={t.status === 'done'} onChange={() => onToggle(t)}
              aria-label={`Mark “${t.title}” ${t.status === 'done' ? 'not done' : 'done'}`} />
            <div className="grow"><strong>{t.title}</strong>
              {t.description && <small>{t.description}</small>}</div>
            <span className={`badge priority-${t.priority}`}>{label(t.priority)}</span>
            <span className={`badge status-${t.status}`}>{label(t.status)}</span>
            <small className={overdue ? 'overdue' : 'muted'}>
              {t.due_date ? `${overdue ? 'Overdue · ' : 'Due '}${fmtDate(t.due_date)}` : 'No due date'}
            </small>
            <RowActions onEdit={() => onEdit(t)} onDelete={() => onDelete(t)} />
          </div>
        );
      })}
    </section>
  );
}

function Activities({ rows, onDelete }) {
  if (!rows.length) return <Empty text="No activities yet. Log a call, meeting or note with “+ New activity”." />;
  return (
    <section className="panel timeline">
      {rows.map((a) => (
        <div className="list-row" key={a.id}>
          <span className="activity-icon">{label(a.type)[0]}</span>
          <div className="grow"><strong>{a.subject}</strong>
            {a.notes && <p className="muted">{a.notes}</p>}
            <small>{label(a.type)} · {a.created_by_name || 'Someone'} · {fmtDate(a.created_at)}</small></div>
          <RowActions onDelete={() => onDelete(a)} />
        </div>
      ))}
    </section>
  );
}

function EntityModal({ entity, item, data, onClose, onSave }) {
  const cfg = ENTITY_CONFIG[entity];
  const [values, setValues] = useState(() => {
    const init = {};
    for (const [key, , type] of cfg.fields) {
      let v = item?.[key] ?? '';
      if (type === 'date' && v) v = String(v).slice(0, 10);
      init[key] = v;
    }
    return init;
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const optionsFor = (type) => {
    if (type === 'company') return (data?.companies || []).map((c) => [c.id, c.name]);
    if (type === 'contact') return (data?.contacts || [])
      .map((c) => [c.id, `${c.first_name} ${c.last_name || ''}`.trim()]);
    return [];
  };

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const payload = { ...values };
      if ('value' in payload && payload.value !== '') payload.value = Number(payload.value);
      await onSave(payload);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true"
        aria-label={`${item ? 'Edit' : 'New'} ${cfg.singular}`}
        onClick={(e) => e.stopPropagation()}>
        <div className="panel-head">
          <h2>{item ? `Edit ${cfg.singular}` : `New ${cfg.singular}`}</h2>
          <button className="icon-btn dark" onClick={onClose} aria-label="Close">×</button>
        </div>
        <form onSubmit={submit} className="form-grid">
          {cfg.fields.map(([key, text, type = 'text', required, options]) => (
            <label key={key} className={type === 'textarea' ? 'full' : ''}>
              {text}{required ? ' *' : ''}
              {type === 'textarea' ? (
                <textarea rows={3} value={values[key]}
                  onChange={(e) => setValues({ ...values, [key]: e.target.value })} />
              ) : type === 'select' ? (
                <select value={values[key] || options[0]}
                  onChange={(e) => setValues({ ...values, [key]: e.target.value })}>
                  {options.map((o) => <option key={o} value={o}>{label(o)}</option>)}
                </select>
              ) : type === 'company' || type === 'contact' ? (
                <select value={values[key] || ''}
                  onChange={(e) => setValues({ ...values, [key]: e.target.value })}>
                  <option value="">— None —</option>
                  {optionsFor(type).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
              ) : (
                <input type={type} required={required} min={type === 'number' ? 0 : undefined}
                  step={type === 'number' ? '0.01' : undefined} value={values[key]}
                  onChange={(e) => setValues({ ...values, [key]: e.target.value })} />
              )}
            </label>
          ))}
          {error && <div className="error-box full" role="alert">{error}</div>}
          <div className="form-actions full">
            <button type="button" className="secondary" onClick={onClose}>Cancel</button>
            <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
          </div>
        </form>
      </div>
    </div>
  );
}
