'use client';

import SiteHeader from '@/components/SiteHeader';
import { useEffect, useState } from 'react';
import { STATUS_LABEL } from '@/lib/distribution';
import { allowedAdminStatuses } from '@/lib/release-workflow';

type RightsClaim = {
  id: string;
  user_id: string;
  kind: string;
  state: string;
  reason?: string | null;
  evidence_path: string;
  sha256: string;
  decided_by?: string | null;
};

export default function AdminDistribution() {
  const [items, setItems] = useState<any[]>([]);
  const [claims, setClaims] = useState<RightsClaim[]>([]);
  const [claimReasons, setClaimReasons] = useState<Record<string, string>>({});
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [forbidden, setForbidden] = useState(false);
  const [msg, setMsg] = useState('');
  const [rightsMsg, setRightsMsg] = useState('');
  const [viewerRole, setViewerRole] = useState('');

  const load = () => fetch('/api/admin/releases', { cache: 'no-store' }).then(async r => {
    if (r.status === 401) { location.href = '/login'; return { releases: [] }; }
    if (r.status === 403) { setForbidden(true); setReady(true); return { releases: [] }; }
    return r.json();
  }).then(j => { setItems(j.releases || []); setViewerRole(j.viewerRole || ''); setReady(true); }).catch(() => { setLoadError(true); setReady(true); });

  const loadRights = () => fetch('/api/admin/distribution/rights', { cache: 'no-store' })
    .then(r => r.ok ? r.json() : { claims: [] })
    .then(j => setClaims(Array.isArray(j.claims) ? j.claims : []))
    .catch(() => setClaims([]));

  useEffect(() => { load(); loadRights(); }, []);

  const edit = (id: string, patch: any) => setItems(s => s.map(r => r.id === id ? { ...r, ...patch } : r));
  const save = async (r: any) => {
    const deliveryStatus = r.status === 'delivered' || r.status === 'live';
    const needsReason = r.status === 'rejected' || r.status === 'changes_requested';
    if (deliveryStatus && !window.confirm('Confirm only if this release was actually delivered through a licensed distributor. Continue?')) return;
    if (needsReason && !String(r.reject_reason || '').trim() && !window.confirm('Save this status without a reason for the artist? Continue?')) return;
    setMsg('Saving…');
    const res = await fetch('/api/admin/releases', { method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: r.id, status: r.status, admin_note: r.admin_note, reject_reason: r.reject_reason, private_note: r.private_note, upc: r.upc, store_links: r.store_links, delivery_confirmed: deliveryStatus }) });
    const j = await res.json().catch(() => ({}));
    setMsg(res.ok ? 'Saved.' : j.error || 'Error.');
  };

  const decideClaim = async (input: {
    claimId: string;
    decision: 'verified' | 'needs_info' | 'rejected';
  }) => {
    const { claimId, decision } = input;
    const reason = String(claimReasons[claimId] || '').trim();
    if (decision !== 'verified' && !reason) {
      setRightsMsg('A decision reason is required for needs_info and rejected.');
      return;
    }
    setRightsMsg('Recording decision…');
    const res = await fetch('/api/admin/distribution/rights', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ claimId, decision, reason }),
    });
    const j = await res.json().catch(() => ({}));
    setRightsMsg(res.ok ? `Rights evidence ${j.state || 'updated'}.` : j.error || 'Error.');
    if (res.ok) loadRights();
  };

  if (forbidden) return (
    <main>
      <SiteHeader />
      <section className="section page"><div className="forbidden"><h1>403</h1><p>This account is not HER9AL staff.</p></div></section>
    </main>
  );

  return (
    <main>
      <SiteHeader />
      <section className="section page">
        <div className="section-head"><div><span>ADMIN</span><h1>Distribution queue.</h1>
          <p className="subcopy">Review submissions, download files, deliver via your licensed distributor, then record confirmed delivery.</p></div></div>
        <div className="panel dist-disclaimer"><div><strong>Manual delivery mode</strong><p>No automatic Spotify/Apple delivery adapter is implemented. Download approved assets, deliver them through the licensed distributor account, and only then choose Delivery package prepared or Live (confirmed). Editors may review; only owners/admins can confirm delivery.</p></div></div>
        {msg && <div className="dist-ok">{msg}</div>}
        <div className="library-list">
          {!ready && !loadError && <div className="empty-state" role="status">Loading the distribution queue…</div>}
          {loadError && <div className="empty-state" role="alert">The distribution queue could not be loaded right now.</div>}
          {items.map(r => {
            const allowed = allowedAdminStatuses(r.status);
            const statuses = allowed.includes(r.status) ? allowed : [r.status, ...allowed];
            return (
            <article className="panel dist-admin" key={r.id}>
              <div className="dist-release"><img src={r.cover_url} alt="" />
                <div><h3>{r.title} — {r.primary_artist}</h3>
                  <p>{r.release_type.toUpperCase()} · {r.genre} · {r.release_date || 'No date'} · {r.platforms.join(', ')}</p>
                  <p>Artist: {r.artist?.artist_name} ({r.artist?.country || '—'}) · rights confirmed: {r.rights_confirmed ? 'yes' : 'no'}</p>
                  <div className="dist-links">{r.files.map((f: any, i: number) => f.url && <a key={i} href={f.url} target="_blank" rel="noreferrer">⬇ {f.title}</a>)}</div></div></div>
              <div className="form-grid">
                 <label>Status<select value={r.status} onChange={e => edit(r.id, { status: e.target.value })}>{statuses.map(k => <option key={k} value={k} disabled={k === r.status || (['delivered','live'].includes(k)&&!['owner','admin'].includes(viewerRole))}>{STATUS_LABEL[k] || k}</option>)}</select></label>
                <label>UPC<input value={r.upc || ''} onChange={e => edit(r.id, { upc: e.target.value })} /></label>
                <label>Spotify link<input value={r.store_links?.spotify || ''} onChange={e => edit(r.id, { store_links: { ...r.store_links, spotify: e.target.value } })} /></label>
                <label>Apple Music link<input value={r.store_links?.apple || ''} onChange={e => edit(r.id, { store_links: { ...r.store_links, apple: e.target.value } })} /></label>
                <label>YouTube link<input value={r.store_links?.youtube || ''} onChange={e => edit(r.id, { store_links: { ...r.store_links, youtube: e.target.value } })} /></label>
                <label>Note to artist<input value={r.admin_note || ''} onChange={e => edit(r.id, { admin_note: e.target.value })} /></label>
                <label>Reason (shown to artist)<input value={r.reject_reason || ''} onChange={e => edit(r.id, { reject_reason: e.target.value })} /></label>
                <label>Private staff note<input value={r.private_note || ''} onChange={e => edit(r.id, { private_note: e.target.value })} /></label>
              </div>
              {r.events?.length > 0 && <div className="dist-history"><b>Status history</b><ul>{r.events.map((e: any) => <li key={e.id}>{e.from_status || '—'} → {e.to_status} · {new Date(e.created_at).toLocaleString()}{e.note ? ` — ${e.note}` : ''}</li>)}</ul></div>}
              <div className="cta">
                <button className="primary small" onClick={() => save(r)}>Save</button>
                <button className="secondary small" onClick={() => { navigator.clipboard.writeText(JSON.stringify(r.package, null, 2)); setMsg('Delivery package copied.'); }}>Copy delivery package</button>
              </div>
            </article>
            );
          })}
          {ready && !loadError && !items.length && <div className="empty-state">No submissions yet.</div>}
        </div>
      </section>

      <section className="section page">
        <div className="section-head"><div><span>RIGHTS EVIDENCE</span><h2>Verify submitted proof.</h2>
          <p className="subcopy">This is an internal evidence workflow only. Legal acceptance remains blocked pending counsel review; a verified file is not a legal conclusion.</p></div></div>
        {rightsMsg && <div className="dist-ok" role="status">{rightsMsg}</div>}
        <div className="library-list">
          {claims.length === 0 && <div className="empty-state">No rights evidence claims are waiting for a decision.</div>}
          {claims.map((claim: RightsClaim) => {
            const open = claim.state === 'submitted' || claim.state === 'needs_info';
            return (
              <article className="panel dist-admin" key={claim.id}>
                <div><h3>{claim.kind} evidence</h3>
                  <p>State: {claim.state} · SHA-256: <code>{claim.sha256}</code></p>
                  <p>Private file path: <code>{claim.evidence_path}</code></p>
                  {claim.reason && <p>Last reason: {claim.reason}</p>}
                </div>
                {open && <div className="form-grid">
                  <label>Decision reason<input value={claimReasons[claim.id] || ''} onChange={e => setClaimReasons(s => ({ ...s, [claim.id]: e.target.value }))} /></label>
                  <div className="cta">
                    <button className="primary small" onClick={() => decideClaim({ claimId: claim.id, decision: 'verified' })}>Verify evidence</button>
                    <button className="secondary small" onClick={() => decideClaim({ claimId: claim.id, decision: 'needs_info' })}>Request more info</button>
                    <button className="secondary small" onClick={() => decideClaim({ claimId: claim.id, decision: 'rejected' })}>Reject evidence</button>
                  </div>
                </div>}
              </article>
            );
          })}
        </div>
      </section>
    </main>
  );
}
