const BASE = '/api';

async function req(method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || 'Request failed');
  }
  return res.json();
}

export const api = {
  getCampaigns: () => req('GET', '/campaigns'),
  getCampaign: (id) => req('GET', `/campaigns/${id}`),
  createCampaign: (data) => req('POST', '/campaigns', data),
  updateCampaign: (id, data) => req('PUT', `/campaigns/${id}`, data),
  deleteCampaign: (id) => req('DELETE', `/campaigns/${id}`),
  launchCampaign: (id) => req('POST', `/campaigns/${id}/launch`),
  pauseCampaign: (id) => req('POST', `/campaigns/${id}/pause`),
  resumeCampaign: (id) => req('POST', `/campaigns/${id}/resume`),

  getContacts: (campaignId, params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return req('GET', `/campaigns/${campaignId}/contacts?${qs}`);
  },
  getAllContacts: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return req('GET', `/contacts?${qs}`);
  },
  importContacts: (campaignId, csv) => req('POST', `/campaigns/${campaignId}/contacts/import`, { csv }),
  removeContact: (campaignId, contactId) => req('DELETE', `/campaigns/${campaignId}/contacts/${contactId}`),
  blacklistContact: (contactId, reason) => req('POST', `/contacts/${contactId}/blacklist`, { reason }),

  preview: (subject, body, contact) => req('POST', '/preview', { subject, body, contact }),

  getBlacklist: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return req('GET', `/blacklist?${qs}`);
  },
  addToBlacklist: (email, reason) => req('POST', '/blacklist', { email, reason }),
  importBlacklist: (csv) => req('POST', '/blacklist/import', { csv }),
  removeFromBlacklist: (id) => req('DELETE', `/blacklist/${id}`),

  getInboxes: () => req('GET', '/inboxes'),
  createInbox: (data) => req('POST', '/inboxes', data),
  updateInbox: (id, data) => req('PUT', `/inboxes/${id}`, data),
  deleteInbox: (id) => req('DELETE', `/inboxes/${id}`),

  getSettings: () => req('GET', '/settings'),
  updateSettings: (data) => req('PUT', '/settings', data),

  getAnalytics: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return req('GET', `/analytics?${qs}`);
  }
};
