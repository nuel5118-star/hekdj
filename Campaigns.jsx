import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { api } from './api.js';

export default function Campaigns() {
  const [campaigns, setCampaigns] = useState([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('all');

  const load = () => api.getCampaigns().then(c => setCampaigns(c || [])).finally(() => setLoading(false));
  useEffect(() => { load(); }, []);

  const filtered = filter === 'all' ? campaigns : campaigns.filter(c => c.status === filter);

  const handlePause = async (e, id) => { e.preventDefault(); await api.pauseCampaign(id); load(); };
  const handleResume = async (e, id) => { e.preventDefault(); await api.resumeCampaign(id); load(); };
  const handleDelete = async (e, id, name) => {
    e.preventDefault();
    if (!confirm(`Delete "${name}"? This cannot be undone.`)) return;
    await api.deleteCampaign(id); load();
  };

  const counts = { all: campaigns.length, draft: 0, active: 0, paused: 0, completed: 0 };
  campaigns.forEach(c => { if (counts[c.status] !== undefined) counts[c.status]++; });

  return (
    <div>
      <div className="topbar">
        <div>
          <div className="topbar-title">Campaigns</div>
          <div className="topbar-sub">{campaigns.length} total</div>
        </div>
        <Link to="/campaigns/new" className="btn btn-primary">
          <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
          New Campaign
        </Link>
      </div>

      <div className="page fade-in">
        {/* Filter tabs */}
        <div className="tabs">
          {['all','active','paused','draft','completed'].map(s => (
            <div key={s} className={`tab${filter===s?' active':''}`} onClick={() => setFilter(s)}>
              {s.charAt(0).toUpperCase()+s.slice(1)} <span style={{color:'var(--text-muted)',fontWeight:400,marginLeft:4}}>({counts[s]||0})</span>
            </div>
          ))}
        </div>

        <div className="card" style={{padding:0,overflow:'hidden'}}>
          {loading ? (
            <div style={{padding:'32px',textAlign:'center',color:'var(--text-muted)'}}>Loading...</div>
          ) : filtered.length === 0 ? (
            <div className="empty">
              <div className="empty-icon">✉️</div>
              <div className="empty-title">No campaigns</div>
              <div className="empty-sub">Create your first campaign to get started</div>
              <Link to="/campaigns/new" className="btn btn-primary" style={{display:'inline-flex'}}>New Campaign</Link>
            </div>
          ) : (
            filtered.map(c => {
              const steps = c.campaign_steps?.length || 0;
              return (
                <Link key={c.id} to={`/campaigns/${c.id}`} className="campaign-row">
                  <div style={{display:'flex',alignItems:'center',gap:12,flex:1}}>
                    <span className={`dot dot-${c.status}`} />
                    <div style={{flex:1}}>
                      <div style={{fontWeight:600,fontSize:13,color:'var(--text)'}}>{c.name}</div>
                      <div style={{fontSize:12,color:'var(--text-muted)',marginTop:2,display:'flex',gap:12}}>
                        <span>{steps} email step{steps!==1?'s':''}</span>
                        <span>Cap: {c.daily_cap}/day</span>
                        <span>Created {new Date(c.created_at).toLocaleDateString()}</span>
                      </div>
                    </div>
                  </div>
                  <div style={{display:'flex',alignItems:'center',gap:8}}>
                    <span className={`badge badge-${c.status}`}>{c.status}</span>
                    {c.status === 'active' && (
                      <button onClick={e => handlePause(e,c.id)} className="btn btn-secondary btn-sm">Pause</button>
                    )}
                    {c.status === 'paused' && (
                      <button onClick={e => handleResume(e,c.id)} className="btn btn-primary btn-sm">Resume</button>
                    )}
                    <Link to={`/campaigns/${c.id}/edit`} onClick={e=>e.stopPropagation()} className="btn btn-secondary btn-sm">Edit</Link>
                    <button onClick={e => handleDelete(e,c.id,c.name)} className="btn btn-danger btn-sm">
                      <svg width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>
                    </button>
                    <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><polyline points="9 18 15 12 9 6"/></svg>
                  </div>
                </Link>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
