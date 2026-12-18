// Expense tracker: email import (Google Apps Script).
//
// Runs inside one of your Gmail accounts, every 5 minutes. It sends the emails
// that your Gmail filter labels "Transactions" (bank, card and wallet alerts)
// to the expense tracker's importEmail function, which queues them for you to
// review in the app. Nothing else in the mailbox is read or sent.
//
// Access: read-only Gmail (it cannot send, delete or change mail), external
// requests (to call the function), and your Google identity (email address),
// which proves to the function which Gmail account is calling. No password or
// secret is stored here.
//
// Setup: see docs/email-import-setup.md in the expense tracker repo.

const LABEL = 'Transactions';
// How far back each run looks. Emails already sent are remembered for longer
// than this, so each is sent once.
const LOOK_BACK = 'newer_than:2d';
// Emails you sent or forwarded yourself share the alert's conversation, and
// so its label; they are skipped.
const NOT_MINE = '-from:me';
const REMEMBER_MS = 4 * 24 * 60 * 60 * 1000;
const MAX_TEXT = 50000; // the function rejects longer emails

/** Run by the trigger. Sends new labelled emails. */
function importEmails() {
  sendMatching_(`label:${LABEL} ${LOOK_BACK} ${NOT_MINE}`);
}

/**
 * Run by hand once after setup to send older labelled emails, e.g.
 * importOlder(30) for the last 30 days.
 */
function importOlder(days) {
  sendMatching_(`label:${LABEL} newer_than:${Number(days) || 30}d ${NOT_MINE}`);
}

/**
 * Run once by hand: checks the settings, creates the 5-minute trigger, and
 * logs this account's email and "audience" to add in the app
 * (More -> Email import).
 */
function setup() {
  importUrl_();
  if (!Gmail.Users.Labels.list('me').labels.some((l) => l.name === LABEL)) {
    throw new Error(
      `Create the Gmail label "${LABEL}" and a filter that applies it first.`
    );
  }
  for (const trigger of ScriptApp.getProjectTriggers()) {
    if (trigger.getHandlerFunction() === 'importEmails') {
      ScriptApp.deleteTrigger(trigger);
    }
  }
  ScriptApp.newTrigger('importEmails').timeBased().everyMinutes(5).create();

  const token = identity_();
  Logger.log(
    'Trigger created. In the app, add this account under More -> Email import:\n' +
      `  Email:    ${token.email}\n  Audience: ${token.aud}`
  );
}

function sendMatching_(query) {
  const url = importUrl_();
  const props = PropertiesService.getScriptProperties();
  const sent = JSON.parse(props.getProperty('SENT_IDS') || '{}');
  const now = Date.now();

  for (const { id } of listMessages_(query)) {
    if (sent[id]) continue;
    const message = Gmail.Users.Messages.get('me', id, { format: 'full' });
    const response = UrlFetchApp.fetch(url, {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: `Bearer ${ScriptApp.getIdentityToken()}` },
      payload: JSON.stringify(toEmail_(message)),
      muteHttpExceptions: true,
    });
    const status = response.getResponseCode();
    if (status === 200) {
      sent[id] = now;
    } else if (status === 400) {
      // The function will never accept it; log and move on.
      Logger.log(`Skipped ${id}: ${response.getContentText()}`);
      sent[id] = now;
    } else {
      // 401/403: setup problem; 5xx: try again next run.
      saveSent_(props, sent, now);
      throw new Error(`Import failed (${status}): ${response.getContentText()}`);
    }
  }
  saveSent_(props, sent, now);
}

function listMessages_(query) {
  const messages = [];
  let pageToken;
  do {
    const page = Gmail.Users.Messages.list('me', {
      q: query,
      maxResults: 100,
      pageToken,
    });
    messages.push(...(page.messages || []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return messages;
}

function saveSent_(props, sent, now) {
  for (const id of Object.keys(sent)) {
    if (now - sent[id] > REMEMBER_MS) delete sent[id];
  }
  props.setProperty('SENT_IDS', JSON.stringify(sent));
}

function toEmail_(message) {
  const header = (name) =>
    (message.payload.headers || []).find(
      (h) => h.name.toLowerCase() === name.toLowerCase()
    )?.value || '';
  return {
    messageId: message.id,
    from: header('From').slice(0, 1000),
    subject: header('Subject').slice(0, 1000),
    date: new Date(Number(message.internalDate)).toISOString(),
    text: bodyText_(message.payload).slice(0, MAX_TEXT),
  };
}

/** The email's text: the plain-text part, or the HTML part as text. */
function bodyText_(payload) {
  const parts = [];
  const walk = (part) => {
    parts.push(part);
    (part.parts || []).forEach(walk);
  };
  walk(payload);
  const decode = (part) => {
    const data = part.body.data;
    // The Gmail service usually returns bytes; sometimes base64url text
    // without padding.
    const bytes =
      typeof data === 'string'
        ? Utilities.base64DecodeWebSafe(
            data + '='.repeat((4 - (data.length % 4)) % 4)
          )
        : data;
    return Utilities.newBlob(bytes).getDataAsString('UTF-8');
  };
  const plain = parts.find((p) => p.mimeType === 'text/plain' && p.body?.data);
  if (plain) return decode(plain).trim();
  const html = parts.find((p) => p.mimeType === 'text/html' && p.body?.data);
  return html ? htmlToText_(decode(html)) : '';
}

function htmlToText_(html) {
  const entities = {
    nbsp: ' ',
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    '#39': "'",
    '#8377': '₹',
    rupee: '₹',
  };
  return html
    .replace(/<(style|script)[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<\/(td|th)>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&([#a-z0-9]+);/gi, (match, name) =>
      entities[name.toLowerCase()] ?? match
    )
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();
}

function importUrl_() {
  const url =
    PropertiesService.getScriptProperties().getProperty('IMPORT_URL');
  if (!url) {
    throw new Error(
      'Set the script property IMPORT_URL (Project Settings -> Script properties).'
    );
  }
  return url;
}

/** The claims of this account's identity token (email, aud, ...). */
function identity_() {
  const token = ScriptApp.getIdentityToken();
  if (!token) throw new Error('No identity token: check the openid scope.');
  let part = token.split('.')[1];
  part += '='.repeat((4 - (part.length % 4)) % 4);
  return JSON.parse(
    Utilities.newBlob(Utilities.base64DecodeWebSafe(part)).getDataAsString()
  );
}
