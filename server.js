import express from 'express';
import cors from 'cors';
import cron from 'node-cron';
import { createClient } from '@supabase/supabase-js';
import { parse } from 'csv-parse/sync';
import { formatInTimeZone, toZonedTime } from 'date-fns-tz';
import { addDays, isWeekend, setHours, setMinutes, parseISO, isBefore, isAfter } from 'date-fns';
import axios from 'axios';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));

const SUPABASE_URL = 'https://rgqaptfxmcvuptfuwike.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ6ImFub24iLCJpYXQiOjE3NzU3OTg3NzcsImV4cCI6MjA5MTM3NDc3N30.9OoUlnfNF33efgCcwtunuZVKx3RFhwNWo04jSgGwlrc';

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

// ── HELPERS ──────────────────────────────────────────────────────────────────

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || '').trim());
}

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function formatName(name) {
  if (!name) return '';
  return String(name).trim().replace(/\w\S*/g, w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
}

function applyVariables(template, contact, fallbacks = {}) {
  const defaults = {
    first_name: 'there',
    last_name: '',
    company: 'your company',
    city: 'your area',
    phone: '',
    ...fallbacks
  };

  return template.replace(/\{\{(\w+)(?:\s*\|\s*"?([^"}]*)"?)?\}\}/g, (match, key, fallback) => {
    const value = contact[key] || contact[key.toLowerCase()] || contact[key.toUpperCase()];
    const formatted = key === 'first_name' || key === 'last_name' ? formatName(value) : value;
    if (formatted && String(formatted).trim()) return String(formatted).trim();
    if (fallback !== undefined) return fallback;
    return defaults[key] || '';
  });
}

function detectAutoReply(subject, body) {
  const autoReplyPatterns = [
    /out of office/i, /auto.?reply/i, /automatic reply/i, /away from/i,
    /on vacation/i, /on leave/i, /will be back/i, /currently unavailable/i,
    /do not reply/i, /noreply/i, /no-reply/i
  ];
  const text = `${subject || ''} ${body || ''}`;
  return autoReplyPatterns.some(p => p.test(text));
}

function detectUnsubscribe(body) {
  const patterns = [
    /unsubscribe/i, /remove me/i, /opt out/i, /opt-out/i,
    /stop emailing/i, /stop contacting/i, /take me off/i,
    /don't (contact|email|message)/i, /please remove/i
  ];
  return patterns.some(p => p.test(body || ''));
}

function detectBounce(subject, body) {
  const patterns = [
    /delivery.*failed/i, /undeliverable/i, /bounce/i,
    /does not exist/i, /no such user/i, /invalid.*address/i,
    /mailbox.*full/i, /user.*unknown/i, /550/i, /521/i
  ];
  const text = `${subject || ''} ${body || ''}`;
  return patterns.some(p => p.test(text));
}

async function getSettings() {
  const { data } = await supabase.from('settings').select('*').single();
  return data || {};
}

async function getInboxes() {
  const { data } = await supabase.from('inboxes').select('*').eq('active', true).order('created_at');
  return data || [];
}

async function getDailyCount(inbox) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const { count } = await supabase
    .from('sequence_sends')
    .select('*', { count: 'exact', head: true })
    .eq('inbox', inbox)
    .gte('sent_at', today.toISOString());
  return count || 0;
}

async function getTotalDailyCount() {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const { count } = await supabase
    .from('sequence_sends')
    .select('*', { count: 'exact', head: true })
    .gte('sent_at', today.toISOString());
  return count || 0;
}

async function isBlacklisted(email) {
  const { data } = await supabase
    .from('blacklist')
    .select('id')
    .eq('email', normalizeEmail(email))
    .limit(1);
  return data && data.length > 0;
}

async function addToBlacklist(email, reason) {
  const normalized = normalizeEmail(email);
  await supabase.from('blacklist').upsert({ email: normalized, reason, created_at: new Date().toISOString() }, { onConflict: 'email' });
}

async function getContactStatus(email, campaignId) {
  const normalized = normalizeEmail(email);
  // Check replies
  const { data: replies } = await supabase
    .from('email_events')
    .select('id')
    .eq('recipient', normalized)
    .eq('type', 'reply')
    .limit(1);
  if (replies && replies.length > 0) return 'replied';

  // Check bounces
  const { data: bounces } = await supabase
    .from('contact_statuses')
    .select('status')
    .eq('email', normalized)
    .limit(1);
  if (bounces && bounces.length > 0) return bounces[0].status;

  return 'active';
}

function getNextBusinessDay(date, timezone = 'America/New_York') {
  let next = new Date(date);
  next.setDate(next.getDate() + 1);
  while (isWeekend(next)) {
    next.setDate(next.getDate() + 1);
  }
  return next;
}

function getScheduledTime(baseDate, delayDays, sendHour = 9, timezone = 'America/New_York') {
  let scheduled = new Date(baseDate);
  let daysAdded = 0;
  while (daysAdded < delayDays) {
    scheduled.setDate(scheduled.getDate() + 1);
    if (!isWeekend(scheduled)) daysAdded++;
  }
  // Set to send hour in recipient timezone
  scheduled.setHours(sendHour, Math.floor(Math.random() * 30), 0, 0);
  return scheduled;
}

// ── DATABASE SETUP ────────────────────────────────────────────────────────────

async function setupDatabase() {
  // Create all tables if they don't exist
  const tables = [
    `CREATE TABLE IF NOT EXISTS campaigns (
      id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
      name TEXT NOT NULL,
      status TEXT DEFAULT 'draft',
      webhook_url TEXT,
      daily_cap INTEGER DEFAULT 500,
      per_inbox_cap INTEGER DEFAULT 100,
      send_hour_start INTEGER DEFAULT 9,
      send_hour_end INTEGER DEFAULT 17,
      skip_weekends BOOLEAN DEFAULT true,
      timezone TEXT DEFAULT 'America/New_York',
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS campaign_steps (
      id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
      campaign_id UUID REFERENCES campaigns(id) ON DELETE CASCADE,
      step_number INTEGER NOT NULL,
      subject TEXT NOT NULL,
      body TEXT NOT NULL,
      delay_days INTEGER DEFAULT 2,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS contacts (
      id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
      campaign_id UUID REFERENCES campaigns(id) ON DELETE CASCADE,
      email TEXT NOT NULL,
      first_name TEXT,
      last_name TEXT,
      company TEXT,
      city TEXT,
      phone TEXT,
      custom_fields JSONB DEFAULT '{}',
      status TEXT DEFAULT 'active',
      current_step INTEGER DEFAULT 0,
      assigned_inbox TEXT,
      next_send_at TIMESTAMPTZ,
      enrolled_at TIMESTAMPTZ DEFAULT NOW(),
      finished_at TIMESTAMPTZ,
      UNIQUE(campaign_id, email)
    )`,
    `CREATE TABLE IF NOT EXISTS sequence_sends (
      id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
      campaign_id UUID,
      contact_id UUID,
      email TEXT,
      inbox TEXT,
      step_number INTEGER,
      subject TEXT,
      sent_at TIMESTAMPTZ DEFAULT NOW(),
      status TEXT DEFAULT 'sent'
    )`,
    `CREATE TABLE IF NOT EXISTS blacklist (
      id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      reason TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS contact_statuses (
      id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      status TEXT NOT NULL,
      reason TEXT,
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS inboxes (
      id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      label TEXT,
      active BOOLEAN DEFAULT true,
      daily_cap INTEGER DEFAULT 100,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )`,
    `CREATE TABLE IF NOT EXISTS settings (
      id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
      webhook_url TEXT,
      daily_cap INTEGER DEFAULT 500,
      per_inbox_cap INTEGER DEFAULT 100,
      send_hour_start INTEGER DEFAULT 9,
      send_hour_end INTEGER DEFAULT 17,
      skip_weekends BOOLEAN DEFAULT true,
      timezone TEXT DEFAULT 'America/New_York',
      updated_at TIMESTAMPTZ DEFAULT NOW()
    )`
  ];

  for (const sql of tables) {
    const { error } = await supabase.rpc('exec_sql', { sql });
    if (error && !error.message.includes('already exists')) {
      console.log('Table setup note:', error.message);
    }
  }
}

// ── CAMPAIGNS API ─────────────────────────────────────────────────────────────

app.get('/api/campaigns', async (req, res) => {
  const { data, error } = await supabase
    .from('campaigns')
    .select(`*, campaign_steps(*), contacts(count)`)
    .order('created_at', { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

app.get('/api/campaigns/:id', async (req, res) => {
  const { data, error } = await supabase
    .from('campaigns')
    .select(`*, campaign_steps(*)`)
    .eq('id', req.params.id)
    .single();
  if (error) return res.status(404).json({ error: 'Not found' });
  res.json(data);
});

app.post('/api/campaigns', async (req, res) => {
  const { name, steps, daily_cap, per_inbox_cap, send_hour_start, send_hour_end, skip_weekends, timezone } = req.body;
  const settings = await getSettings();

  const { data: campaign, error } = await supabase
    .from('campaigns')
    .insert({
      name,
      status: 'draft',
      daily_cap: daily_cap || settings.daily_cap || 500,
      per_inbox_cap: per_inbox_cap || settings.per_inbox_cap || 100,
      send_hour_start: send_hour_start || settings.send_hour_start || 9,
      send_hour_end: send_hour_end || settings.send_hour_end || 17,
      skip_weekends: skip_weekends !== undefined ? skip_weekends : true,
      timezone: timezone || settings.timezone || 'America/New_York',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    })
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });

  if (steps && steps.length > 0) {
    const stepRows = steps.map((s, i) => ({
      campaign_id: campaign.id,
      step_number: i + 1,
      subject: s.subject,
      body: s.body,
      delay_days: s.delay_days || 2
    }));
    await supabase.from('campaign_steps').insert(stepRows);
  }

  res.json(campaign);
});

app.put('/api/campaigns/:id', async (req, res) => {
  const { name, steps, status, daily_cap, per_inbox_cap, send_hour_start, send_hour_end, skip_weekends, timezone } = req.body;

  const { data: campaign, error } = await supabase
    .from('campaigns')
    .update({ name, status, daily_cap, per_inbox_cap, send_hour_start, send_hour_end, skip_weekends, timezone, updated_at: new Date().toISOString() })
    .eq('id', req.params.id)
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });

  if (steps) {
    await supabase.from('campaign_steps').delete().eq('campaign_id', req.params.id);
    const stepRows = steps.map((s, i) => ({
      campaign_id: req.params.id,
      step_number: i + 1,
      subject: s.subject,
      body: s.body,
      delay_days: s.delay_days || 2
    }));
    await supabase.from('campaign_steps').insert(stepRows);
  }

  res.json(campaign);
});

app.delete('/api/campaigns/:id', async (req, res) => {
  await supabase.from('contacts').delete().eq('campaign_id', req.params.id);
  await supabase.from('campaign_steps').delete().eq('campaign_id', req.params.id);
  const { error } = await supabase.from('campaigns').delete().eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ ok: true });
});

app.post('/api/campaigns/:id/pause', async (req, res) => {
  await supabase.from('campaigns').update({ status: 'paused', updated_at: new Date().toISOString() }).eq('id', req.params.id);
  res.json({ ok: true });
});

app.post('/api/campaigns/:id/resume', async (req, res) => {
  await supabase.from('campaigns').update({ status: 'active', updated_at: new Date().toISOString() }).eq('id', req.params.id);
  res.json({ ok: true });
});

app.post('/api/campaigns/:id/launch', async (req, res) => {
  const { data: campaign } = await supabase
    .from('campaigns')
    .select('*, campaign_steps(*)')
    .eq('id', req.params.id)
    .single();

  if (!campaign) return res.status(404).json({ error: 'Campaign not found' });
  if (!campaign.campaign_steps || campaign.campaign_steps.length === 0) {
    return res.status(400).json({ error: 'Campaign has no steps' });
  }

  const { data: contacts } = await supabase
    .from('contacts')
    .select('*')
    .eq('campaign_id', req.params.id)
    .eq('status', 'active')
    .eq('current_step', 0);

  if (!contacts || contacts.length === 0) {
    return res.status(400).json({ error: 'No contacts to send to' });
  }

  const inboxes = await getInboxes();
  if (inboxes.length === 0) return res.status(400).json({ error: 'No active inboxes configured' });

  // Assign inboxes and schedule first send
  const now = new Date();
  for (let i = 0; i < contacts.length; i++) {
    const inbox = inboxes[i % inboxes.length];
    const firstSend = getScheduledTime(now, 0, campaign.send_hour_start || 9);
    if (isBefore(firstSend, now)) firstSend.setDate(firstSend.getDate() + 1);

    await supabase.from('contacts').update({
      assigned_inbox: inbox.email,
      current_step: 1,
      next_send_at: firstSend.toISOString(),
      status: 'active'
    }).eq('id', contacts[i].id);
  }

  await supabase.from('campaigns').update({ status: 'active', updated_at: new Date().toISOString() }).eq('id', req.params.id);
  res.json({ ok: true, scheduled: contacts.length });
});

// ── CONTACTS API ──────────────────────────────────────────────────────────────

app.get('/api/campaigns/:id/contacts', async (req, res) => {
  const page = parseInt(req.query.page || '1');
  const pageSize = 50;
  const offset = (page - 1) * pageSize;
  const status = req.query.status;

  let query = supabase
    .from('contacts')
    .select('*', { count: 'exact' })
    .eq('campaign_id', req.params.id)
    .order('enrolled_at', { ascending: false })
    .range(offset, offset + pageSize - 1);

  if (status && status !== 'all') query = query.eq('status', status);

  const { data, count, error } = await query;
  if (error) return res.status(500).json({ error: error.message });
  res.json({ contacts: data || [], total: count || 0, page, pageSize });
});

app.post('/api/campaigns/:id/contacts/import', async (req, res) => {
  const { csv, skipDuplicates = true } = req.body;
  if (!csv) return res.status(400).json({ error: 'No CSV data provided' });

  let records;
  try {
    records = parse(csv, {
      columns: true,
      skip_empty_lines: true,
      trim: true,
      bom: true
    });
  } catch (e) {
    return res.status(400).json({ error: 'Invalid CSV format: ' + e.message });
  }

  const results = { imported: 0, skipped: 0, invalid: 0, duplicates: 0, errors: [] };
  const campaignId = req.params.id;

  // Normalize column headers
  const normalizedRecords = records.map(row => {
    const normalized = {};
    Object.entries(row).forEach(([k, v]) => {
      normalized[k.toLowerCase().replace(/\s+/g, '_')] = v;
    });
    return normalized;
  });

  const emailsSeen = new Set();

  for (const record of normalizedRecords) {
    const email = normalizeEmail(record.email || record.email_address || record.e_mail || '');

    if (!email || !isValidEmail(email)) {
      results.invalid++;
      if (email) results.errors.push(`Invalid email: ${email}`);
      continue;
    }

    if (emailsSeen.has(email)) {
      results.duplicates++;
      continue;
    }
    emailsSeen.add(email);

    // Check blacklist
    if (await isBlacklisted(email)) {
      results.skipped++;
      continue;
    }

    // Check if already in this campaign
    const { data: existing } = await supabase
      .from('contacts')
      .select('id')
      .eq('campaign_id', campaignId)
      .eq('email', email)
      .limit(1);

    if (existing && existing.length > 0) {
      if (skipDuplicates) { results.duplicates++; continue; }
    }

    const contactData = {
      campaign_id: campaignId,
      email,
      first_name: formatName(record.first_name || record.firstname || record.name?.split(' ')[0] || ''),
      last_name: formatName(record.last_name || record.lastname || record.name?.split(' ').slice(1).join(' ') || ''),
      company: record.company || record.company_name || record.business || '',
      city: record.city || record.location || '',
      phone: record.phone || record.phone_number || record.mobile || '',
      custom_fields: JSON.stringify(record),
      status: 'active',
      current_step: 0,
      enrolled_at: new Date().toISOString()
    };

    const { error } = await supabase.from('contacts').upsert(contactData, { onConflict: 'campaign_id,email' });
    if (error) {
      results.errors.push(`Failed to import ${email}: ${error.message}`);
    } else {
      results.imported++;
    }
  }

  res.json(results);
});

app.delete('/api/campaigns/:campaignId/contacts/:contactId', async (req, res) => {
  await supabase.from('contacts').update({ status: 'removed' }).eq('id', req.params.contactId);
  res.json({ ok: true });
});

app.post('/api/contacts/:id/blacklist', async (req, res) => {
  const { data: contact } = await supabase.from('contacts').select('email').eq('id', req.params.id).single();
  if (contact) {
    await addToBlacklist(contact.email, req.body.reason || 'manual');
    await supabase.from('contacts').update({ status: 'blacklisted' }).eq('email', contact.email);
  }
  res.json({ ok: true });
});

// ── PREVIEW API ───────────────────────────────────────────────────────────────

app.post('/api/preview', async (req, res) => {
  const { subject, body, contact } = req.body;
  const previewContact = contact || {
    first_name: 'John',
    last_name: 'Smith',
    company: 'Acme Corp',
    city: 'Chicago',
    phone: '555-1234'
  };

  const previewSubject = applyVariables(subject || '', previewContact);
  const previewBody = applyVariables(body || '', previewContact);

  // Detect missing variables
  const missingVars = [];
  const varRegex = /\{\{(\w+)[^}]*\}\}/g;
  let match;
  while ((match = varRegex.exec(body || '')) !== null) {
    const key = match[1];
    if (!previewContact[key] && !previewContact[key?.toLowerCase()]) {
      missingVars.push(key);
    }
  }

  res.json({ subject: previewSubject, body: previewBody, missingVars });
});

// ── GLOBAL CONTACTS API ──────────────────────────────────────────────────────
app.get("/api/contacts", async (req, res) => {
  const page = parseInt(req.query.page || "1");
  const pageSize = 50;
  const offset = (page - 1) * pageSize;
  const status = req.query.status;
  const campaignId = req.query.campaign_id;
  const search = req.query.search;
  let query = supabase.from("contacts").select("*", { count: "exact" }).order("enrolled_at", { ascending: false }).range(offset, offset + pageSize - 1);
  if (status && status !== "all") query = query.eq("status", status);
  if (campaignId) query = query.eq("campaign_id", campaignId);
  if (search) query = query.or(`email.ilike.%${search}%,first_name.ilike.%${search}%,last_name.ilike.%${search}%,company.ilike.%${search}%`);
  const { data, count, error } = await query;
  if (error) return res.status(500).json({ error: error.message });
  res.json({ contacts: data || [], total: count || 0, page, pageSize });
});


// ── BLACKLIST API ─────────────────────────────────────────────────────────────

app.get('/api/blacklist', async (req, res) => {
  const page = parseInt(req.query.page || '1');
  const pageSize = 50;
  const offset = (page - 1) * pageSize;
  const { data, count } = await supabase
    .from('blacklist')
    .select('*', { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(offset, offset + pageSize - 1);
  res.json({ items: data || [], total: count || 0 });
});

app.post('/api/blacklist', async (req, res) => {
  const { email, reason } = req.body;
  if (!email || !isValidEmail(email)) return res.status(400).json({ error: 'Invalid email' });
  await addToBlacklist(email, reason || 'manual');
  await supabase.from('contacts').update({ status: 'blacklisted' }).eq('email', normalizeEmail(email));
  res.json({ ok: true });
});

app.post('/api/blacklist/import', async (req, res) => {
  const { csv } = req.body;
  let records;
  try {
    records = parse(csv, { columns: true, skip_empty_lines: true, trim: true });
  } catch (e) {
    return res.status(400).json({ error: 'Invalid CSV' });
  }

  let added = 0;
  for (const r of records) {
    const email = normalizeEmail(r.email || r.Email || '');
    if (isValidEmail(email)) {
      await addToBlacklist(email, 'bulk_import');
      added++;
    }
  }
  res.json({ added });
});

app.delete('/api/blacklist/:id', async (req, res) => {
  await supabase.from('blacklist').delete().eq('id', req.params.id);
  res.json({ ok: true });
});

// ── INBOXES API ───────────────────────────────────────────────────────────────

app.get('/api/inboxes', async (req, res) => {
  const { data } = await supabase.from('inboxes').select('*').order('created_at');
  res.json(data || []);
});

app.post('/api/inboxes', async (req, res) => {
  const { email, label, daily_cap } = req.body;
  if (!email || !isValidEmail(email)) return res.status(400).json({ error: 'Invalid email' });
  const { data, error } = await supabase.from('inboxes').upsert({
    email: normalizeEmail(email), label, daily_cap: daily_cap || 100, active: true
  }, { onConflict: 'email' }).select().single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

app.put('/api/inboxes/:id', async (req, res) => {
  const { label, active, daily_cap } = req.body;
  const { data, error } = await supabase.from('inboxes').update({ label, active, daily_cap }).eq('id', req.params.id).select().single();
  if (error) return res.status(500).json({ error: error.message });
  res.json(data);
});

app.delete('/api/inboxes/:id', async (req, res) => {
  await supabase.from('inboxes').delete().eq('id', req.params.id);
  res.json({ ok: true });
});

// ── SETTINGS API ──────────────────────────────────────────────────────────────

app.get('/api/settings', async (req, res) => {
  const settings = await getSettings();
  res.json(settings);
});

app.put('/api/settings', async (req, res) => {
  const { webhook_url, daily_cap, per_inbox_cap, send_hour_start, send_hour_end, skip_weekends, timezone } = req.body;
  const existing = await getSettings();

  let result;
  if (existing.id) {
    const { data } = await supabase.from('settings').update({
      webhook_url, daily_cap, per_inbox_cap, send_hour_start, send_hour_end, skip_weekends, timezone,
      updated_at: new Date().toISOString()
    }).eq('id', existing.id).select().single();
    result = data;
  } else {
    const { data } = await supabase.from('settings').insert({
      webhook_url, daily_cap, per_inbox_cap, send_hour_start, send_hour_end, skip_weekends, timezone
    }).select().single();
    result = data;
  }
  res.json(result);
});

// ── ANALYTICS API ─────────────────────────────────────────────────────────────

app.get('/api/analytics', async (req, res) => {
  const { campaign_id, date } = req.query;

  let fromDate = null;
  const now = new Date();
  if (date === 'today') fromDate = new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString();
  else if (date === 'week') fromDate = new Date(now.getTime() - 7 * 86400000).toISOString();
  else if (date === 'month') fromDate = new Date(now.getTime() - 30 * 86400000).toISOString();

  let query = supabase.from('email_events').select('type, inbox, campaign, created_at');
  if (fromDate) query = query.gte('created_at', fromDate);
  if (campaign_id) query = query.eq('campaign', campaign_id);

  const { data: events } = await query;
  const ev = events || [];

  const sends = ev.filter(e => e.type === 'send').length;
  const opens = ev.filter(e => e.type === 'open').length;
  const clicks = ev.filter(e => e.type === 'click').length;
  const replies = ev.filter(e => e.type === 'reply').length;

  // Daily breakdown for chart
  const dailyMap = {};
  ev.forEach(e => {
    const day = e.created_at?.split('T')[0];
    if (!day) return;
    if (!dailyMap[day]) dailyMap[day] = { date: day, sends: 0, opens: 0, clicks: 0, replies: 0 };
    dailyMap[day][e.type === 'send' ? 'sends' : e.type + 's']++;
  });
  const daily = Object.values(dailyMap).sort((a, b) => a.date.localeCompare(b.date)).slice(-30);

  // Inbox breakdown
  const inboxMap = {};
  ev.forEach(e => {
    if (!e.inbox) return;
    if (!inboxMap[e.inbox]) inboxMap[e.inbox] = { inbox: e.inbox, sends: 0, opens: 0, replies: 0 };
    if (e.type === 'send') inboxMap[e.inbox].sends++;
    if (e.type === 'open') inboxMap[e.inbox].opens++;
    if (e.type === 'reply') inboxMap[e.inbox].replies++;
  });

  res.json({
    totals: { sends, opens, clicks, replies, total: ev.length },
    rates: {
      open_rate: sends > 0 ? ((opens / sends) * 100).toFixed(1) : '0.0',
      click_rate: sends > 0 ? ((clicks / sends) * 100).toFixed(1) : '0.0',
      reply_rate: sends > 0 ? ((replies / sends) * 100).toFixed(1) : '0.0'
    },
    daily,
    inboxes: Object.values(inboxMap)
  });
});

// ── REPLY WEBHOOK (update contact status) ────────────────────────────────────

app.post('/api/reply-received', async (req, res) => {
  const { sender_email, subject, body, is_auto_reply } = req.body;
  const email = normalizeEmail(sender_email || '');
  if (!email) return res.json({ ok: true });

  const autoReply = is_auto_reply || detectAutoReply(subject, body);
  const unsub = detectUnsubscribe(body);
  const bounce = detectBounce(subject, body);

  if (bounce) {
    await addToBlacklist(email, 'bounce');
    await supabase.from('contacts').update({ status: 'bounced' }).eq('email', email);
    await supabase.from('contact_statuses').upsert({ email, status: 'bounced', updated_at: new Date().toISOString() }, { onConflict: 'email' });
  } else if (unsub) {
    await addToBlacklist(email, 'unsubscribed');
    await supabase.from('contacts').update({ status: 'unsubscribed' }).eq('email', email);
  } else if (!autoReply) {
    await supabase.from('contacts').update({ status: 'replied', finished_at: new Date().toISOString() }).eq('email', email);
    await supabase.from('contact_statuses').upsert({ email, status: 'replied', updated_at: new Date().toISOString() }, { onConflict: 'email' });
  }
  // Auto-replies are flagged but don't stop the sequence

  res.json({ ok: true, action: bounce ? 'bounced' : unsub ? 'unsubscribed' : autoReply ? 'auto_reply_ignored' : 'replied' });
});

// ── SCHEDULER ─────────────────────────────────────────────────────────────────

async function runScheduler() {
  console.log(`[${new Date().toISOString()}] Scheduler tick`);

  const settings = await getSettings();
  if (!settings.webhook_url) {
    console.log('No webhook URL configured, skipping');
    return;
  }

  const totalToday = await getTotalDailyCount();
  const dailyCap = settings.daily_cap || 500;
  if (totalToday >= dailyCap) {
    console.log(`Daily cap reached (${totalToday}/${dailyCap})`);
    return;
  }

  const now = new Date();
  const inboxes = await getInboxes();
  const inboxCounts = {};

  // Get contacts due to send
  const { data: dueSends } = await supabase
    .from('contacts')
    .select('*, campaigns!inner(*, campaign_steps(*))')
    .eq('status', 'active')
    .lte('next_send_at', now.toISOString())
    .not('next_send_at', 'is', null)
    .gt('current_step', 0)
    .order('next_send_at', { ascending: true })
    .limit(dailyCap - totalToday);

  if (!dueSends || dueSends.length === 0) return;

  for (const contact of dueSends) {
    if (totalToday + (inboxCounts._total || 0) >= dailyCap) break;

    const campaign = contact.campaigns;
    if (!campaign || campaign.status !== 'active') continue;

    // Check inbox cap
    const inbox = contact.assigned_inbox;
    if (!inbox) continue;

    inboxCounts[inbox] = inboxCounts[inbox] || await getDailyCount(inbox);
    const inboxCap = campaign.per_inbox_cap || 100;
    if (inboxCounts[inbox] >= inboxCap) continue;

    // Check blacklist
    if (await isBlacklisted(contact.email)) {
      await supabase.from('contacts').update({ status: 'blacklisted' }).eq('id', contact.id);
      continue;
    }

    // Check if replied
    const status = await getContactStatus(contact.email, campaign.id);
    if (status === 'replied' || status === 'bounced' || status === 'unsubscribed') {
      await supabase.from('contacts').update({ status, finished_at: new Date().toISOString() }).eq('id', contact.id);
      continue;
    }

    // Get the step
    const steps = campaign.campaign_steps?.sort((a, b) => a.step_number - b.step_number) || [];
    const stepIndex = steps.findIndex(s => s.step_number === contact.current_step);
    const step = steps[stepIndex];

    if (!step) {
      // Sequence complete
      await supabase.from('contacts').update({ status: 'completed', finished_at: new Date().toISOString(), next_send_at: null }).eq('id', contact.id);
      continue;
    }

    // Apply variables
    const subject = applyVariables(step.subject, contact);
    const body = applyVariables(step.body, contact);

    // Fire webhook
    try {
      await axios.post(settings.webhook_url, {
        to: contact.email,
        subject,
        body,
        inbox,
        campaign_id: campaign.id,
        contact_id: contact.id,
        step: contact.current_step
      }, { timeout: 10000 });

      // Track send
      await supabase.from('email_events').insert({
        type: 'send',
        recipient: contact.email,
        subject,
        inbox,
        campaign: campaign.name,
        created_at: new Date().toISOString()
      });

      await supabase.from('sequence_sends').insert({
        campaign_id: campaign.id,
        contact_id: contact.id,
        email: contact.email,
        inbox,
        step_number: contact.current_step,
        subject,
        sent_at: new Date().toISOString(),
        status: 'sent'
      });

      // Schedule next step
      const nextStep = steps[stepIndex + 1];
      if (nextStep) {
        const nextDate = getScheduledTime(now, nextStep.delay_days, campaign.send_hour_start || 9);
        await supabase.from('contacts').update({
          current_step: nextStep.step_number,
          next_send_at: nextDate.toISOString()
        }).eq('id', contact.id);
      } else {
        // Last step done
        await supabase.from('contacts').update({
          status: 'completed',
          finished_at: new Date().toISOString(),
          next_send_at: null
        }).eq('id', contact.id);
      }

      inboxCounts[inbox] = (inboxCounts[inbox] || 0) + 1;
      inboxCounts._total = (inboxCounts._total || 0) + 1;

    } catch (err) {
      console.error(`Failed to send to ${contact.email}:`, err.message);
      // Soft retry — will try again next tick
    }
  }
}

// Run scheduler every 5 minutes
cron.schedule('*/5 * * * *', runScheduler);

// ── SERVE REACT APP ───────────────────────────────────────────────────────────

app.use(express.static(path.join(__dirname, 'dist')));
app.get('*', (req, res) => {
  if (req.path.startsWith('/api')) return res.status(404).json({ error: 'Not found' });
  res.sendFile(path.join(__dirname, 'dist/index.html'));
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => console.log(`Sequencer running on port ${PORT}`));
