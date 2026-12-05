const express = require('express');
const path = require('path');

// Build dist/ from website/ at startup. dist/ is gitignored, and Hostinger's
// default Node deployment runs `npm install` + `npm start` without
// `npm run build` — building here makes the server self-sufficient on any host.
require('./build');

const app = express();
app.set('trust proxy', 1);   // Hostinger fronts this, so req.ip is the real client
const PORT = process.env.PORT || 3000;

const GHL_WEBHOOK = 'https://services.leadconnectorhq.com/hooks/Lt1hJmen7QrCZZJy7bzf/webhook-trigger/0e1dc81a-9083-4e12-be50-a0aa1d486a27';

const DIST = path.join(__dirname, 'dist');

app.use(express.json());

app.use((req, res, next) => {
  if (req.headers.host && req.headers.host.startsWith('www.')) {
    return res.redirect(301, 'https://southyorkshirepropertybuyers.com' + req.url);
  }
  next();
});

// Every asset was going out with cache-control: max-age=0, so a visitor
// refetched the stylesheet, the scripts and the images on every page they
// looked at. HTML stays uncached because a deploy must show immediately, but
// the rest can be held: the stylesheet and scripts are versioned in the markup
// (styles.css?v=27), so bumping that number is how we bust them.
const YEAR = 365 * 24 * 60 * 60 * 1000;
const WEEK = 7 * 24 * 60 * 60 * 1000;

app.use(express.static(DIST, {
  setHeaders(res, filePath) {
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    } else if (/[\\/](css|js)[\\/]/.test(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=' + WEEK / 1000);
    } else if (/[\\/](images|media)[\\/]/.test(filePath)) {
      res.setHeader('Cache-Control', 'public, max-age=' + YEAR / 1000 + ', immutable');
    } else {
      res.setHeader('Cache-Control', 'public, max-age=' + WEEK / 1000);
    }
  }
}));

// ---------------------------------------------------------------------------
// Lead spam filtering.
//
// Splitting the form over several pages would not help: the form is not what
// gets attacked. This endpoint is public, so a bot can POST straight to it
// without ever loading a page. Everything below sits in front of the GHL
// webhook, which is unchanged.
//
// A rejected submission is logged and answered with { ok: true }. Telling a bot
// it failed invites a retry with different values; telling it that it worked
// usually ends the attempt. A real person who somehow trips a rule still sees
// the normal thank-you page, so nobody is left staring at an error.
// ---------------------------------------------------------------------------

const ALLOWED_HOSTS = ['southyorkshirepropertybuyers.com', 'www.southyorkshirepropertybuyers.com'];

// Store only a path on our site in the notes fallback, independent of any
// later tagged arrival. An absent first visit remains unknown.
function firstSitePath(raw) {
  if (typeof raw !== 'string' || !/^https?:\/\//i.test(raw)) return '';
  try {
    const url = new URL(raw);
    if (!ALLOWED_HOSTS.includes(url.hostname) || url.username || url.password || url.port) return '';
    const path = url.pathname;
    return path.length <= 256 && /^\/(?:[a-z0-9_-]+\/)*(?:[a-z0-9_-]+(?:\.html?)?)?$/i.test(path) ? path : '';
  } catch (_) { return ''; }
}

function publicReferrerHost(raw) {
  if (typeof raw !== 'string' || raw.length > 253) return '';
  const host = raw.toLowerCase().replace(/\.$/, '');
  // Accept a bare DNS hostname only. Full URLs, credentials and IPs never go into notes.
  return /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(host)
    && !ALLOWED_HOSTS.includes(host) ? host : '';
}
// Classify the acquisition evidence attached to this enquiry. Keep the
// capture method (website) and the contact's original source independent.
function websiteEnquirySource(lead) {
  const tag = value => typeof value === 'string' ? value.trim().toLowerCase() : '';
  const source = tag(lead.utm_source);
  const medium = tag(lead.utm_medium);
  const campaign = tag(lead.utm_campaign);
  const google = source === 'google' || source === 'googleads' || source === 'google_ads';
  const paid = ['cpc', 'ppc', 'paid', 'paidsearch', 'paid_search', 'paid-search'].includes(medium);
  const socialSource = /^(meta|facebook|fb|instagram|ig|tiktok|linkedin|twitter|x|pinterest|youtube)$/.test(source);
  const paidSocial = /^(paidsocial|paid[-_ ]social|social[-_ ]paid)$/.test(medium);
  const searchSource = /^(google|bing|yahoo|duckduckgo|ecosia)$/.test(source);
  const hasClickId = ['gclid', 'gbraid', 'wbraid'].some(key =>
    typeof lead[key] === 'string' && /^[\w.-]{6,512}$/.test(lead[key]) &&
    !/^(undefined|null|unknown|\(not set\))$/i.test(lead[key]));

  // Disagreeing explicit tags and click IDs cannot identify one source.
  if (hasClickId) {
    if ((source && !google) || (medium && !paid && medium !== 'display' && medium !== 'cpm')) {
      return 'Website (unattributed)';
    }
    return 'Google Ads';
  }
  if (google && paid) return 'Google Ads';
  if (google && medium === 'organic' && campaign === 'business_profile') return 'Google Business Profile';
  if ((socialSource && paid) || paidSocial) return 'Paid social';
  if (medium === 'email' || medium === 'e-mail') return 'Email';
  if (socialSource && ['organic', 'social', 'organic_social', 'organic-social'].includes(medium)) return 'Organic social';
  if (searchSource && medium === 'organic') return 'Organic search';
  const chatgpt = source === 'chatgpt.com' || source === 'chat.openai.com' || source === 'chatgpt';
  if (chatgpt && (!medium || medium === 'referral')) return 'ChatGPT referral';
  if (medium === 'referral') return 'Referral';
  if (source || medium || campaign || tag(lead.utm_content) || tag(lead.utm_term)) return 'Other campaigns';

  // The client already falls back to the first visit when no tagged landing
  // exists. A tagged visit with no referrer must never borrow an older one.
  const host = publicReferrerHost(lead.acquisitionReferrerHost);
  if (!host || host.endsWith('.southyorkshirepropertybuyers.com') ||
      /\.(local|localhost|internal|test|invalid)$/.test(host)) return 'Website (unattributed)';
  if (host === 'chatgpt.com' || host === 'chat.openai.com') return 'ChatGPT referral';
  if (/^(?:www\.)?(?:google\.(?:com|co\.uk|ie)|bing\.com|duckduckgo\.com|ecosia\.org)$/.test(host) ||
      /^(?:(?:uk\.)?search\.)yahoo\.com$/.test(host)) return 'Organic search';
  if (/(^|\.)(?:facebook\.com|instagram\.com|linkedin\.com|tiktok\.com|pinterest\.com|youtube\.com|twitter\.com|x\.com|t\.co)$/.test(host)) {
    // An untagged social referrer does not distinguish a promoted post
    // from a free post. Keep it out of both organic and paid social.
    return 'Social referral (unattributed)';
  }
  return 'Referral';
}

const MIN_FILL_MS = 3000;        // nobody types nine fields faster than this
const RATE_LIMIT = 20;           // submissions per IP per hour. Deliberately
                                 // generous: UK mobile carriers use CGNAT, so
                                 // many real people share one address. A bot
                                 // flood is hundreds, so 20 still stops it
                                 // without ever touching a genuine enquiry.
const RATE_WINDOW_MS = 60 * 60 * 1000;
const RELAY_TIMEOUT_MS = 10 * 1000;

const recent = new Map();

function rateLimited(ip) {
  const now = Date.now();
  const hits = (recent.get(ip) || []).filter(t => now - t < RATE_WINDOW_MS);
  hits.push(now);
  recent.set(ip, hits);
  if (recent.size > 5000) {
    for (const [k, v] of recent) if (!v.some(t => now - t < RATE_WINDOW_MS)) recent.delete(k);
  }
  return hits.length > RATE_LIMIT;
}

// Field length ceilings. Generous for a real person, but they stop the
// enormous values spam tends to carry. localPart is 45 rather than the RFC's
// 64 because real addresses are far shorter and the spam that got through here
// used very long local parts.
const MAX = { name: 80, email: 254, localPart: 45, address: 200, notes: 2000 };

// Digits that are obviously not a phone number. Two signals, both chosen so a
// real number cannot trip them: almost no digit variety (0000000000,
// 07000000000, 5555555555), or a long unbroken counting run (1234567890). The
// run threshold is 9, tuned by testing real numbers: an 0800 number and a
// Spanish mobile both contain runs of 7 and 8, so anything tighter rejected
// genuine callers. Turning away a real seller costs far more than letting one
// spam lead through, and the honeypot and timing checks are the strong layers
// anyway.
function fakeDigits(d) {
  if (new Set(d).size <= 2) return true;
  let run = 1;
  for (let i = 1; i < d.length; i++) {
    const step = +d[i] - +d[i - 1];
    run = (step === 1 || step === -1) ? run + 1 : 1;
    if (run >= 9) return true;
  }
  return false;
}

// Accepts a UK number in any of the ways people actually type it, and a genuine
// international number too: an owner selling a UK property from abroad is a
// real case and must not be turned away.
function phoneIsPlausible(raw) {
  let v = String(raw || '').replace(/[^\d+]/g, '');
  if (!v) return false;

  if (v.startsWith('+') && !v.startsWith('+44')) {
    const d = v.slice(1);
    return d.length >= 8 && d.length <= 15 && !fakeDigits(d);
  }

  v = v.replace(/^\+?44/, '0');
  if (/^[1237]\d{9}$/.test(v)) v = '0' + v;   // typed without the leading zero

  if (!/^0[123478]\d{8,9}$/.test(v)) return false;
  return !fakeDigits(v.slice(1));
}

function emailIsPlausible(raw) {
  const v = String(raw || '').trim();
  if (!v || v.length > MAX.email) return false;
  if (!/^[^@\s]+@[^@\s.]+\.[^@\s]{2,}$/.test(v)) return false;
  const [local, domain] = v.split('@');
  if (local.length > MAX.localPart) return false;
  if (domain.length > 190) return false;
  return true;
}

function looksLikePerson(body) {
  const name = `${body.firstName || ''} ${body.lastName || ''}`.trim();
  const address = String(body.address1 || '').trim();
  const notes = String(body.notes || '');

  if (name.length < 2) return 'no name';
  if (name.length > MAX.name) return 'name absurdly long';
  if (!address) return 'no property address';
  if (address.length > MAX.address) return 'address absurdly long';
  if (notes.length > MAX.notes) return 'message absurdly long';

  const gotPhone = phoneIsPlausible(body.phone);
  const gotEmail = emailIsPlausible(body.email);

  // One good contact route is enough, but a supplied value that is clearly junk
  // is a spam signal in its own right even when the other field is fine.
  if (body.sourcePage === 'get-offer' &&
      (body.callbackEmailTestArm === 'control' || body.callbackEmailTestArm === 'optional')) {
    if (!gotPhone) return 'callback test requires a phone number';
    if (!gotEmail && (body.callbackEmailTestArm === 'control' || body.writtenOfferRequested === true)) {
      return 'email required for this enquiry';
    }
  }
  // Callback-first offer form: a phone number alone is a complete callback
  // request, but a written offer still needs somewhere to send it.
  if (body.sourcePage === 'get-offer' && body.writtenOfferRequested === true && !gotEmail) {
    return 'email required for a written offer';
  }
  if (!gotPhone && !gotEmail) return 'no usable phone or email';
  if (String(body.phone || '').trim() && !gotPhone) return 'phone not a real number';
  if (String(body.email || '').trim() && !gotEmail) return 'email not usable';

  if (/https?:\/\/|\[url=|<a\s/i.test(notes)) return 'links in message';
  return null;
}

function reject(reason) {
  // Operational logs need a reason, not the seller's contact details or the
  // visitor-controlled origin, user agent and message.
  console.warn('[lead-rejected]', JSON.stringify({
    reason,
    at: new Date().toISOString()
  }));
}

app.post('/api/submit', async (req, res) => {
  const body = req.body || {};

  // 1. Honeypot. Only something reading the DOM blindly fills this.
  if (String(body._hp || '').trim()) {
    reject('honeypot');
    return res.json({ ok: true, accepted: false });
  }

  // 2. Submitted impossibly fast. Absent on older cached pages, so only
  //    enforced when the field is actually present.
  if (typeof body._elapsed === 'number' && body._elapsed < MIN_FILL_MS) {
    reject('too fast');
    return res.json({ ok: true, accepted: false });
  }

  // 3. Posted from somewhere other than the site.
  const origin = req.headers.origin || req.headers.referer || '';
  if (origin) {
    let host = '';
    try { host = new URL(origin).hostname; } catch (_) {}
    if (host && !ALLOWED_HOSTS.includes(host)) {
      reject('bad origin');
      return res.json({ ok: true, accepted: false });
    }
  }

  // 4. Not enough to be a lead.
  const problem = looksLikePerson(body);
  if (problem) {
    reject(problem);
    return res.json({ ok: true, accepted: false });
  }

  // 5. Flooding from one address.
  if (rateLimited(req.ip)) {
    reject('rate limit');
    return res.json({ ok: true, accepted: false });
  }

  // Strip anti-spam signals before forwarding the validated enquiry.
  const { _hp, _elapsed, writtenOfferRequested, callbackEmailTestArm, ...lead } = body;

  // Keep seller context readable in the CRM even where an older workflow
  // maps notes but does not yet map the individual optional form fields.
  const sellerContext = ['timeline', 'situation', 'propertyType']
    .filter(key => typeof lead[key] === 'string' && lead[key].trim())
    .map(key => key + ': ' + lead[key].replace(/[\r\n<>]/g, ' ').slice(0, 120));
  if (writtenOfferRequested === true) {
    lead.writtenOfferRequested = true;
    sellerContext.push('Written offer requested: yes');
  }
  if (lead.sourcePage === 'get-offer' && lead.adUserDataConsent === 'granted' &&
      (callbackEmailTestArm === 'control' || callbackEmailTestArm === 'optional')) {
    lead.callbackEmailTestArm = callbackEmailTestArm;
    sellerContext.push('Callback email test v1: ' + callbackEmailTestArm);
  }
  if (sellerContext.length) {
    lead.notes = (lead.notes ? lead.notes + '\n\n' : '') +
      '[Seller enquiry context]\n' + sellerContext.join('\n');
  }

  // Append system metadata only after validating the visitor's original
  // message. Landing URLs must not trip the anti-spam link filter, and the
  // receipt must not consume the visitor's 2,000-character message allowance.
  const receiptKeys = ['landingPage', 'landingUrl', 'enquiryPage', 'sourcePage',
    'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
    'gclid', 'gbraid', 'wbraid', 'adUserDataConsent'];
  const receipt = receiptKeys
    .filter(key => typeof lead[key] === 'string' && lead[key])
    .map(key => key + ': ' + lead[key].replace(/[\r\n<>]/g, ' ').slice(0, 256));
  lead.firstLandingPath = firstSitePath(lead.firstLandingUrl);
  lead.firstReferrerHost = publicReferrerHost(lead.firstReferrerHost);
  lead.acquisitionReferrerHost = publicReferrerHost(lead.acquisitionReferrerHost);
  for (const key of ['firstLandingPath', 'firstReferrerHost', 'acquisitionReferrerHost']) {
    if (lead[key]) receipt.push(key + ': ' + lead[key]);
    else delete lead[key];
  }
  delete lead.websiteEnquirySource;
  if (lead.leadSource === 'website') {
    lead.websiteEnquirySource = websiteEnquirySource(lead);
    receipt.push('websiteEnquirySource: ' + lead.websiteEnquirySource);
  }
  if (receipt.length) {
    lead.notes = (lead.notes ? lead.notes + '\n\n' : '') +
      '[Website enquiry attribution]\n' + receipt.join('\n');
  }

  // Bound the wait so a stalled CRM does not leave the form at "Sending…".
  // Never retry here: the CRM may have received the enquiry before a timeout.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), RELAY_TIMEOUT_MS);
  try {
    const response = await fetch(GHL_WEBHOOK, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(lead),
      signal: controller.signal
    });
    if (!response.ok) {
      console.warn('[lead-relay-failed]', JSON.stringify({
        reason: 'upstream rejected', status: response.status, at: new Date().toISOString()
      }));
      return res.status(502).json({ ok: false });
    }
    console.log('[lead-accepted]', JSON.stringify({
      ok: true, at: new Date().toISOString()
    }));
    res.json({ ok: true });
  } catch (_) {
    const timedOut = controller.signal.aborted;
    // Fetch errors can contain the webhook URL or upstream data. Log only a
    // fixed outcome, and return the same public failure body in either case.
    console.error('[lead-relay-failed]', JSON.stringify({
      reason: timedOut ? 'timeout' : 'network failure', at: new Date().toISOString()
    }));
    res.status(timedOut ? 504 : 502).json({ ok: false });
  } finally {
    clearTimeout(timeout);
  }
});

// Custom 404 — serve the site's 404 page with the correct status code.
app.use((req, res) => {
  res.status(404).sendFile(path.join(DIST, '404.html'));
});

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
