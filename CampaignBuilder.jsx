import { useState, useEffect, useRef } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { api } from './api.js';

const VARS = ['{{first_name}}','{{last_name}}','{{company}}','{{city}}','{{phone}}'];
const TIMEZONES = ['America/New_York','America/Chicago','America/Denver','America/Los_Angeles','Europe/London','Europe/Paris','Africa/Lagos','Africa/Nairobi','Asia/Dubai'];

function StepCard({ step, index, total, onChange, onRemove, onMoveUp, onMoveDown }) {
  const [preview, setPreview] = useState(false);
  const [previewData, setPreviewData] = useState(null);
  const [testContact, setTestContact] = useState({ first_name:'John', last_name:'Smith', company:'Acme Corp', city:'Lagos', phone:'0801234567' });
  const [activeField, setActiveField] = useState('body');
  const [missing, setMissing] = useState([]);
  const subRef = useRef(); const bodyRef = useRef();

  const insertVar = (v) => {
    const ref = activeField === 'subject' ? subRef : bodyRef;
    const el = ref.current; if (!el) return;
    const s = el.selectionStart, e = el.selectionEnd;
    const newVal = el.value.slice(0,s) + v + el.value.slice(e);
    onChange({...step, [activeField]: newVal});
    setTimeout(() => { el.focus(); el.setSelectionRange(s+v.length,s+v.length); }, 0);
  };

  const loadPreview = async () => {
    const res = await api.preview(step.subject, step.body, testContact).catch(()=>null);
    if (res) { setPreviewData(res); setMissing(res.missingVars||[]); }
  };

  const togglePreview = () => { if (!preview) loadPreview(); setPreview(!preview); };

  return (
    <div className="step-card">
      <div style={{display:'flex',alignItems:'center',gap:12,marginBottom:14}}>
        <div className="step-number">{index+1}</div>
        <div style={{flex:1}}>
          <div style={{fontWeight:600,fontSize:13}}>Email {index+1}</div>
          <div style={{fontSize:12,color:'var(--text-muted)'}}>
            {index===0 ? 'First email — sent on launch day' : `Sent ${step.delay_days} business day${step.delay_days!==1?'s':''} after email ${index}`}
          </div>
        </div>
        <div style={{display:'flex',gap:6}}>
          <button onClick={()=>onMoveUp(index)} disabled={index===0} className="action-btn" title="Move up">
            <svg width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><polyline points="18 15 12 9 6 15"/></svg>
          </button>
          <button onClick={()=>onMoveDown(index)} disabled={index===total-1} className="action-btn" title="Move down">
            <svg width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><polyline points="6 9 12 15 18 9"/></svg>
          </button>
          <button onClick={togglePreview} className="action-btn" style={{color: preview?'var(--info)':'var(--text-muted)'}} title="Preview">
            <svg width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
          </button>
          {total > 1 && (
            <button onClick={()=>onRemove(index)} className="action-btn danger" title="Remove">
              <svg width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          )}
        </div>
      </div>

      {/* Variable pills */}
      <div style={{display:'flex',gap:6,flexWrap:'wrap',marginBottom:12,alignItems:'center'}}>
        <span style={{fontSize:11,color:'var(--text-muted)'}}>Insert variable:</span>
        {VARS.map(v => <span key={v} className="var-pill" onClick={()=>insertVar(v)}>{v}</span>)}
        <span style={{fontSize:11,color:'var(--text-muted)'}}>· Click a field first</span>
      </div>

      <div className="form-group">
        <label className="label">Subject Line</label>
        <input ref={subRef} className="input" placeholder="e.g. Quick question about {{company}}" value={step.subject} onChange={e=>onChange({...step,subject:e.target.value})} onFocus={()=>setActiveField('subject')} />
      </div>

      <div className="form-group">
        <label className="label">Email Body</label>
        <textarea ref={bodyRef} className="input" style={{minHeight:150}} placeholder="Hi {{first_name}},&#10;&#10;Write your email here..." value={step.body} onChange={e=>onChange({...step,body:e.target.value})} onFocus={()=>setActiveField('body')} />
      </div>

      {index > 0 && (
        <div style={{display:'flex',alignItems:'center',gap:10,marginTop:4}}>
          <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
          <span style={{fontSize:13,color:'var(--text-secondary)'}}>Wait</span>
          <input type="number" min="1" max="30" className="input" style={{width:64}} value={step.delay_days} onChange={e=>onChange({...step,delay_days:parseInt(e.target.value)||2})} />
          <span style={{fontSize:13,color:'var(--text-secondary)'}}>business days before sending</span>
        </div>
      )}

      {missing.length > 0 && (
        <div className="alert alert-warning" style={{marginTop:10,marginBottom:0}}>
          <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
          Variables without fallback: {missing.join(', ')} — will use default text if contact data is missing
        </div>
      )}

      {preview && (
        <div className="preview-pane" style={{marginTop:14}}>
          <div className="preview-header">
            <div style={{fontSize:12,fontWeight:600,color:'var(--text-secondary)',marginBottom:8}}>Preview with contact data</div>
            <div style={{display:'grid',gridTemplateColumns:'repeat(3,1fr)',gap:8,marginBottom:8}}>
              {Object.entries(testContact).map(([k,v])=>(
                <div key={k}>
                  <label className="label" style={{fontSize:10}}>{k}</label>
                  <input className="input" style={{fontSize:12,padding:'4px 8px'}} value={v} onChange={e=>setTestContact(p=>({...p,[k]:e.target.value}))} onBlur={loadPreview} />
                </div>
              ))}
            </div>
            <button onClick={loadPreview} className="btn btn-secondary btn-sm">Refresh Preview</button>
          </div>
          {previewData && (
            <div className="preview-body">
              <div style={{fontWeight:600,marginBottom:8,paddingBottom:8,borderBottom:'1px solid var(--border)'}}>
                Subject: {previewData.subject || '(empty)'}
              </div>
              <div style={{whiteSpace:'pre-wrap',lineHeight:1.8}}>{previewData.body || '(empty body)'}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function CampaignBuilder() {
  const { id } = useParams();
  const navigate = useNavigate();
  const isEdit = Boolean(id);

  const [name, setName] = useState('');
  const [steps, setSteps] = useState([{subject:'',body:'',delay_days:2}]);
  const [dailyCap, setDailyCap] = useState(500);
  const [perInboxCap, setPerInboxCap] = useState(100);
  const [hourStart, setHourStart] = useState(9);
  const [hourEnd, setHourEnd] = useState(17);
  const [skipWeekends, setSkipWeekends] = useState(true);
  const [timezone, setTimezone] = useState('America/New_York');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(isEdit);

  useEffect(() => {
    if (!isEdit) return;
    api.getCampaign(id).then(c => {
      setName(c.name); setDailyCap(c.daily_cap||500); setPerInboxCap(c.per_inbox_cap||100);
      setHourStart(c.send_hour_start||9); setHourEnd(c.send_hour_end||17);
      setSkipWeekends(c.skip_weekends!==false); setTimezone(c.timezone||'America/New_York');
      const sorted = (c.campaign_steps||[]).sort((a,b)=>a.step_number-b.step_number);
      setSteps(sorted.length>0 ? sorted.map(s=>({subject:s.subject,body:s.body,delay_days:s.delay_days})) : [{subject:'',body:'',delay_days:2}]);
    }).finally(()=>setLoading(false));
  }, [id]);

  const save = async () => {
    if (!name.trim()) { setError('Campaign name is required'); return; }
    for (let i=0;i<steps.length;i++) {
      if (!steps[i].subject.trim()) { setError(`Email ${i+1} needs a subject line`); return; }
      if (!steps[i].body.trim()) { setError(`Email ${i+1} needs a body`); return; }
    }
    setError(''); setSaving(true);
    try {
      const payload = { name, steps, daily_cap:dailyCap, per_inbox_cap:perInboxCap, send_hour_start:hourStart, send_hour_end:hourEnd, skip_weekends:skipWeekends, timezone };
      if (isEdit) { await api.updateCampaign(id, payload); navigate(`/campaigns/${id}`); }
      else { const c = await api.createCampaign(payload); navigate(`/campaigns/${c.id}`); }
    } catch(e) { setError(e.message); } finally { setSaving(false); }
  };

  if (loading) return <div style={{padding:32,color:'var(--text-muted)'}}>Loading...</div>;

  return (
    <div>
      <div className="topbar">
        <div style={{display:'flex',alignItems:'center',gap:12}}>
          <button onClick={()=>navigate(-1)} className="btn btn-secondary btn-sm">← Back</button>
          <div>
            <div className="topbar-title">{isEdit?'Edit Campaign':'New Campaign'}</div>
            <div className="topbar-sub">Build your email sequence</div>
          </div>
        </div>
        <button onClick={save} disabled={saving} className="btn btn-primary">
          <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M19 21H5a2 2 0 01-2-2V5a2 2 0 012-2h11l5 5v11a2 2 0 01-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
          {saving ? 'Saving...' : isEdit ? 'Save Changes' : 'Create Campaign'}
        </button>
      </div>

      <div className="page fade-in" style={{maxWidth:760}}>
        {error && <div className="alert alert-error">{error}</div>}

        {/* Name */}
        <div className="card" style={{marginBottom:16}}>
          <div className="form-group" style={{marginBottom:0}}>
            <label className="label">Campaign Name *</label>
            <input className="input" style={{fontSize:15,fontWeight:500}} placeholder="e.g. Roofing Contractors — May 2026" value={name} onChange={e=>setName(e.target.value)} />
          </div>
        </div>

        {/* Sending rules */}
        <div className="card" style={{marginBottom:16}}>
          <div style={{fontWeight:600,fontSize:13,marginBottom:14,display:'flex',alignItems:'center',gap:8}}>
            <svg width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>
            Sending Rules
          </div>
          <div className="form-row">
            <div className="form-group">
              <label className="label">Total daily cap</label>
              <input type="number" className="input" value={dailyCap} onChange={e=>setDailyCap(parseInt(e.target.value)||500)} />
              <div className="form-hint">Max emails sent per day across all inboxes</div>
            </div>
            <div className="form-group">
              <label className="label">Per inbox daily cap</label>
              <input type="number" className="input" value={perInboxCap} onChange={e=>setPerInboxCap(parseInt(e.target.value)||100)} />
              <div className="form-hint">Max emails per single inbox per day</div>
            </div>
            <div className="form-group">
              <label className="label">Send window start (24h)</label>
              <input type="number" min="0" max="23" className="input" value={hourStart} onChange={e=>setHourStart(parseInt(e.target.value))} />
            </div>
            <div className="form-group">
              <label className="label">Send window end (24h)</label>
              <input type="number" min="0" max="23" className="input" value={hourEnd} onChange={e=>setHourEnd(parseInt(e.target.value))} />
            </div>
            <div className="form-group">
              <label className="label">Timezone</label>
              <select className="input" value={timezone} onChange={e=>setTimezone(e.target.value)}>
                {TIMEZONES.map(tz=><option key={tz} value={tz}>{tz}</option>)}
              </select>
            </div>
            <div className="form-group" style={{display:'flex',alignItems:'center',gap:10,paddingTop:22}}>
              <input type="checkbox" className="checkbox" id="sw" checked={skipWeekends} onChange={e=>setSkipWeekends(e.target.checked)} />
              <label htmlFor="sw" style={{fontSize:13,cursor:'pointer'}}>Skip weekends</label>
            </div>
          </div>
        </div>

        {/* Steps */}
        <div style={{marginBottom:16}}>
          <div style={{display:'flex',alignItems:'center',justifyContent:'space-between',marginBottom:12}}>
            <div style={{fontWeight:600,fontSize:14}}>
              Email Sequence
              <span style={{fontWeight:400,fontSize:12,color:'var(--text-muted)',marginLeft:8}}>{steps.length} email{steps.length!==1?'s':''}</span>
            </div>
            {steps.length < 10 && (
              <button onClick={()=>setSteps(s=>[...s,{subject:'',body:'',delay_days:2}])} className="btn btn-secondary btn-sm">
                <svg width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                Add Step
              </button>
            )}
          </div>

          {/* Timeline */}
          <div style={{display:'flex',alignItems:'center',gap:8,marginBottom:16,flexWrap:'wrap'}}>
            {steps.map((s,i)=>(
              <div key={i} style={{display:'flex',alignItems:'center',gap:6}}>
                <div style={{display:'flex',flexDirection:'column',alignItems:'center',padding:'6px 12px',borderRadius:8,border:`1px solid ${s.subject?'var(--accent)':'var(--border)'}`,background:s.subject?'var(--accent)':'var(--bg)',color:s.subject?'white':'var(--text-muted)',fontSize:12,fontWeight:500,gap:2}}>
                  <span>Email {i+1}</span>
                  {i>0&&<span style={{fontSize:10,opacity:.8}}>+{s.delay_days}d</span>}
                </div>
                {i<steps.length-1&&<span style={{color:'var(--border-strong)',fontSize:16}}>›</span>}
              </div>
            ))}
          </div>

          {steps.map((step,i)=>(
            <div key={i}>
              <StepCard step={step} index={i} total={steps.length}
                onChange={updated=>setSteps(s=>s.map((x,idx)=>idx===i?updated:x))}
                onRemove={idx=>setSteps(s=>s.filter((_,j)=>j!==idx))}
                onMoveUp={idx=>setSteps(s=>{const a=[...s];[a[idx-1],a[idx]]=[a[idx],a[idx-1]];return a;})}
                onMoveDown={idx=>setSteps(s=>{const a=[...s];[a[idx],a[idx+1]]=[a[idx+1],a[idx]];return a;})}
              />
              {i<steps.length-1&&<div className="step-connector"/>}
            </div>
          ))}
        </div>

        {error && <div className="alert alert-error">{error}</div>}

        <div style={{display:'flex',gap:8,justifyContent:'flex-end'}}>
          <button onClick={()=>navigate(-1)} className="btn btn-secondary">Cancel</button>
          <button onClick={save} disabled={saving} className="btn btn-primary">
            {saving?'Saving...':isEdit?'Save Changes':'Create Campaign'}
          </button>
        </div>
      </div>
    </div>
  );
}
