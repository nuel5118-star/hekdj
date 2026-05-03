import { useState, useEffect } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import { api } from './api.js';

function ImportModal({ campaignId, onClose, onDone }) {
  const [csv, setCsv] = useState('');
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleFile = e => {
    const file = e.target.files[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => setCsv(ev.target.result);
    reader.readAsText(file);
  };

  const handleImport = async () => {
    if (!csv.trim()) { setError('Please select a CSV file first'); return; }
    setLoading(true); setError('');
    try { const res = await api.importContacts(campaignId, csv); setResult(res); }
    catch(e) { setError(e.message); }
    finally { setLoading(false); }
  };

  return (
    <div className="modal-overlay">
      <div className="modal">
        <div className="modal-title">Import Contacts</div>
        <div className="modal-sub">Upload a CSV file with columns: email, first_name, last_name, company, city, phone</div>

        {!result ? (
          <>
            <label className="upload-zone" style={{display:'block',cursor:'pointer'}}>
              <div style={{fontSize:28,marginBottom:8}}>📂</div>
              <div style={{fontWeight:500,marginBottom:4}}>Click to select CSV file</div>
              <div style={{fontSize:12,color:'var(--text-muted)'}}>or drag and drop here</div>
              <input type="file" accept=".csv,.txt" style={{display:'none'}} onChange={handleFile} />
              {csv && <div style={{marginTop:12,fontSize:12,color:'var(--success)',fontWeight:500}}>✓ File loaded — {csv.split('\n').length-1} rows detected</div>}
            </label>
            {error && <div className="alert alert-error" style={{marginTop:12}}>{error}</div>}
            <div className="modal-footer">
              <button onClick={onClose} className="btn btn-secondary">Cancel</button>
              <button onClick={handleImport} disabled={loading||!csv} className="btn btn-primary">
                {loading?'Importing...':'Import Contacts'}
              </button>
            </div>
          </>
        ) : (
          <>
            <div style={{display:'grid',gridTemplateColumns:'1fr 1fr',gap:12,marginBottom:16}}>
              {[
                {label:'Imported',val:result.imported,color:'var(--success-bg)',text:'var(--success)'},
                {label:'Duplicates',val:result.duplicates,color:'var(--bg-muted)',text:'var(--text-secondary)'},
                {label:'Invalid Emails',val:result.invalid,color:'var(--danger-bg)',text:'var(--danger)'},
                {label:'Skipped (Blacklist)',val:result.skipped,color:'var(--warning-bg)',text:'var(--warning)'},
              ].map(s=>(
                <div key={s.label} style={{background:s.color,padding:'14px 16px',borderRadius:8,textAlign:'center'}}>
                  <div style={{fontSize:24,fontWeight:700,color:s.text}}>{s.val}</div>
                  <div style={{fontSize:12,color:'var(--text-secondary)',marginTop:2}}>{s.label}</div>
                </div>
              ))}
            </div>
            {result.errors?.length>0&&(
              <div style={{background:'var(--bg-subtle)',borderRadius:8,padding:12,maxHeight:100,overflowY:'auto',marginBottom:12}}>
                {result.errors.slice(0,8).map((e,i)=><div key={i} style={{fontSize:12,color:'var(--danger)',padding:'2px 0'}}>{e}</div>)}
              </div>
            )}
            <div className="modal-footer">
              <button onClick={()=>{onDone();onClose();}} className="btn btn-primary">Done</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default function CampaignDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [campaign, setCampaign] = useState(null);
  const [contacts, setContacts] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState('all');
  const [showImport, setShowImport] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    const [c, ct] = await Promise.all([
      api.getCampaign(id),
      api.getContacts(id, { page, status: statusFilter })
    ]);
    setCampaign(c); setContacts(ct.contacts||[]); setTotal(ct.total||0); setLoading(false);
  };

  useEffect(() => { load(); }, [id, page, statusFilter]);

  const handleLaunch = async () => {
    if (!confirm('Launch this campaign? Emails will start sending according to your schedule.')) return;
    setLaunching(true);
    try {
      const res = await api.launchCampaign(id);
      alert(`🚀 Campaign launched! ${res.scheduled} contacts scheduled.`);
      load();
    } catch(e) { alert('Error: '+e.message); }
    finally { setLaunching(false); }
  };

  if (loading) return <div style={{padding:32,color:'var(--text-muted)'}}>Loading...</div>;
  if (!campaign) return <div style={{padding:32,color:'var(--text-muted)'}}>Campaign not found</div>;

  const steps = (campaign.campaign_steps||[]).sort((a,b)=>a.step_number-b.step_number);
  const totalPages = Math.ceil(total/50);
  const STATUS_FILTERS = ['all','active','completed','replied','bounced','blacklisted','unsubscribed','removed'];

  return (
    <div>
      {showImport && <ImportModal campaignId={id} onClose={()=>setShowImport(false)} onDone={load} />}

      <div className="topbar">
        <div style={{display:'flex',alignItems:'center',gap:12}}>
          <button onClick={()=>navigate('/campaigns')} className="btn btn-secondary btn-sm">← Back</button>
          <div>
            <div style={{display:'flex',alignItems:'center',gap:8}}>
              <div className="topbar-title">{campaign.name}</div>
              <span className={`badge badge-${campaign.status}`}>{campaign.status}</span>
            </div>
            <div className="topbar-sub">{total} contacts · {steps.length} steps · {campaign.daily_cap}/day</div>
          </div>
        </div>
        <div style={{display:'flex',gap:8}}>
          <Link to={`/campaigns/${id}/edit`} className="btn btn-secondary btn-sm">Edit</Link>
          <button onClick={()=>setShowImport(true)} className="btn btn-secondary btn-sm">
            <svg width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
            Import CSV
          </button>
          {campaign.status==='draft' && (
            <button onClick={handleLaunch} disabled={launching} className="btn btn-primary">
              <svg width="13" height="13" fill="currentColor" viewBox="0 0 24 24"><polygon points="5 3 19 12 5 21 5 3"/></svg>
              {launching?'Launching...':'Launch Campaign'}
            </button>
          )}
          {campaign.status==='active' && (
            <button onClick={async()=>{await api.pauseCampaign(id);load();}} className="btn btn-secondary btn-sm">Pause</button>
          )}
          {campaign.status==='paused' && (
            <button onClick={async()=>{await api.resumeCampaign(id);load();}} className="btn btn-primary btn-sm">Resume</button>
          )}
        </div>
      </div>

      <div className="page fade-in">
        {/* Sequence preview */}
        <div className="card" style={{marginBottom:16}}>
          <div className="card-title" style={{marginBottom:14}}>Email Sequence</div>
          <div style={{display:'flex',alignItems:'center',gap:10,overflowX:'auto',paddingBottom:4}}>
            {steps.map((s,i)=>(
              <div key={s.id} style={{display:'flex',alignItems:'center',gap:8,flexShrink:0}}>
                <div style={{background:'var(--bg-subtle)',border:'1px solid var(--border)',borderRadius:10,padding:'10px 16px',minWidth:140}}>
                  <div style={{fontSize:11,fontWeight:600,color:'var(--text-muted)',textTransform:'uppercase',letterSpacing:.5}}>Email {i+1}</div>
                  <div style={{fontSize:13,fontWeight:500,color:'var(--text)',marginTop:2,maxWidth:120,overflow:'hidden',textOverflow:'ellipsis',whiteSpace:'nowrap'}}>{s.subject||'(no subject)'}</div>
                  {i>0&&<div style={{fontSize:11,color:'var(--text-muted)',marginTop:2}}>After {s.delay_days}d</div>}
                </div>
                {i<steps.length-1&&<span style={{color:'var(--border-strong)',fontSize:18}}>›</span>}
              </div>
            ))}
          </div>
        </div>

        {/* Contacts */}
        <div className="card" style={{padding:0,overflow:'hidden'}}>
          <div style={{padding:'16px 20px',borderBottom:'1px solid var(--border)',display:'flex',alignItems:'center',justifyContent:'space-between',flexWrap:'wrap',gap:10}}>
            <div style={{fontWeight:600,fontSize:14}}>Contacts <span style={{fontWeight:400,fontSize:12,color:'var(--text-muted)'}}>({total})</span></div>
            <div style={{display:'flex',gap:6,flexWrap:'wrap'}}>
              {STATUS_FILTERS.map(s=>(
                <button key={s} onClick={()=>{setStatusFilter(s);setPage(1);}} className="btn btn-sm" style={{background:statusFilter===s?'var(--accent)':'var(--bg)',color:statusFilter===s?'white':'var(--text-secondary)',border:`1px solid ${statusFilter===s?'var(--accent)':'var(--border)'}`}}>
                  {s}
                </button>
              ))}
              <button onClick={()=>setShowImport(true)} className="btn btn-primary btn-sm">+ Import</button>
            </div>
          </div>

          {contacts.length===0 ? (
            <div className="empty">
              <div className="empty-icon">👥</div>
              <div className="empty-title">No contacts yet</div>
              <div className="empty-sub">Import a CSV file to add contacts to this campaign</div>
              <button onClick={()=>setShowImport(true)} className="btn btn-primary" style={{display:'inline-flex'}}>Import CSV</button>
            </div>
          ) : (
            <>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Email</th>
                      <th>Name</th>
                      <th>Company</th>
                      <th>Status</th>
                      <th>Step</th>
                      <th>Next Send</th>
                      <th>Inbox</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {contacts.map(c=>(
                      <tr key={c.id}>
                        <td style={{fontFamily:'monospace',fontSize:12}}>{c.email}</td>
                        <td>{[c.first_name,c.last_name].filter(Boolean).join(' ')||'-'}</td>
                        <td style={{color:'var(--text-secondary)'}}>{c.company||'-'}</td>
                        <td><span className={`badge badge-${c.status}`}>{c.status}</span></td>
                        <td style={{color:'var(--text-secondary)'}}>{c.current_step>0?`Step ${c.current_step}`:'Not started'}</td>
                        <td style={{color:'var(--text-secondary)',fontSize:12}}>{c.next_send_at?new Date(c.next_send_at).toLocaleDateString():'-'}</td>
                        <td style={{fontFamily:'monospace',fontSize:11,color:'var(--text-muted)'}}>{c.assigned_inbox?.split('@')[1]||'-'}</td>
                        <td>
                          <div style={{display:'flex',gap:4}}>
                            <button onClick={async()=>{if(!confirm('Remove from sequence?'))return;await api.removeContact(id,c.id);load();}} className="action-btn danger" title="Remove">
                              <svg width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                            </button>
                            <button onClick={async()=>{if(!confirm('Blacklist this contact?'))return;await api.blacklistContact(c.id,'manual');load();}} className="action-btn danger" title="Blacklist">
                              <svg width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {totalPages>1&&(
                <div className="pagination">
                  <button onClick={()=>setPage(p=>Math.max(1,p-1))} disabled={page===1} className="btn btn-secondary btn-sm">← Prev</button>
                  <span className="page-info">Page {page} of {totalPages}</span>
                  <button onClick={()=>setPage(p=>Math.min(totalPages,p+1))} disabled={page===totalPages} className="btn btn-secondary btn-sm">Next →</button>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
