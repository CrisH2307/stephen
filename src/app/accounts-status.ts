/**
 * What `accounts.status` shows in the Stephen window: for each account, connected / sign in again (Gmail only: Google
 * refused the saved sign-in at the last mail read, src/accounts/gmail-refused.ts) / not set / turned off, where the
 * secret was found (Keychain or .env, never the value) and a one-line hint. No network calls. Presence only
 * (secretPresent / gmailTokenPresent: Keychain attributes without `-w`, `.env` key names; review 7, R7-9), so no secret
 * value is fetched on a window refresh. Built on parseAccountsConfig; a missing or broken "accounts" config is tolerated (the problem goes in `note`).
 */
import { AccountsConfigError, parseAccountsConfig, type AccountsConfig } from '../accounts/config.js';
import { gmailRefused } from '../accounts/gmail-refused.js';
import { gmailTokenPresent, secretPresent, type SecretDeps, type SecretName } from '../accounts/secrets.js';
import { untilDate } from '../history/store.js';

export type AccountState = 'connected' | 'sign_in_again' | 'not_set' | 'off';

export interface AccountRow {
  /** 'canvas' | 'calendar' | 'notion' | 'weather' | 'gmail:<n>' */
  id: string;
  name: string;
  state: AccountState;
  /** Where the secret was found; null when there is none (weather needs no secret) or it was not found. */
  source: 'keychain' | '.env' | null;
  /** Extra line, e.g. the weather place. Never a secret. */
  detail?: string;
  hint: string;
}

export interface AccountsStatus {
  accounts: AccountRow[];
  /** Why the config could not be used (defaults were shown instead). */
  note?: string;
}

export const ACCOUNT_HINTS = {
  canvas: 'Put CANVAS_API in .env (or the Keychain item stephen-canvas)',
  calendar: 'Put GOOGLE_CALENDAR_ICS (your secret iCal address) in .env',
  notion: 'Put NOTION_API in .env, then share your to-do database with the integration',
  weather: 'No key needed. Change the place with: stephen accounts weather set <your city> (or <lat> <lon> <label>)',
  gmail: 'Connect it with: stephen connect gmail <label> (the refresh token goes in the Keychain)',
} as const;

export async function accountsStatus(rawAccounts: unknown, deps: SecretDeps = {}, home?: string): Promise<AccountsStatus> {
  let note: string | undefined;
  let cfg: AccountsConfig;
  try {
    cfg = parseAccountsConfig(rawAccounts && typeof rawAccounts === 'object' && !Array.isArray(rawAccounts) ? rawAccounts : {});
  } catch (e) {
    note = e instanceof AccountsConfigError ? e.message : 'could not read the accounts config';
    cfg = parseAccountsConfig({});
  }
  const row = async (id: 'canvas' | 'calendar' | 'notion', name: string, secret: SecretName, on: boolean, detail?: string): Promise<AccountRow> => {
    const hint = ACCOUNT_HINTS[id];
    if (!cfg.enabled || !on) return { id, name, state: 'off', source: null, hint };
    const r = await secretPresent(secret, deps);
    return { id, name, state: r.present ? 'connected' : 'not_set', source: r.source, ...(detail ? { detail } : {}), hint };
  };
  const rows: AccountRow[] = [
    await row('canvas', 'Canvas', 'canvas-token', cfg.canvas.enabled),
    await row('calendar', 'Calendar', 'calendar-ics', cfg.calendar.enabled),
    await row('notion', 'Notion', 'notion-token', cfg.notion.enabled, cfg.notion.todoDatabase ? 'To-do database set' : undefined),
    {
      id: 'weather',
      name: 'Weather',
      state: cfg.enabled && cfg.weather.enabled ? 'connected' : 'off',
      source: null,
      detail: cfg.weather.label,
      hint: ACCOUNT_HINTS.weather,
    },
  ];
  const gmailOn = cfg.enabled && cfg.gmail.enabled;
  for (const [i, label] of cfg.gmail.accounts.entries()) {
    const r = gmailOn ? await gmailTokenPresent(label, deps) : null;
    const refused = r?.present === true && home !== undefined && gmailRefused(home, label);
    rows.push({
      id: `gmail:${i + 1}`,
      name: 'Gmail',
      state: !gmailOn ? 'off' : refused ? 'sign_in_again' : r?.present ? 'connected' : 'not_set',
      source: r?.present ? r.source : null,
      detail: label,
      hint: refused ? `Google no longer accepts this sign-in. In Terminal, run: stephen connect gmail ${label}` : ACCOUNT_HINTS.gmail,
    });
  }
  return { accounts: rows, ...(note ? { note } : {}) };
}

/** The phone link as an Accounts row (docs/ADR-005): on/off, and the phone config's own sign-in. */
export function phoneAccountRow(p: { on: boolean; loggedIn: boolean; expiresAt: string | null }): AccountRow {
  const signIn = p.loggedIn ? `Signed in${untilDate(p.expiresAt)}` : 'Not signed in';
  return {
    id: 'phone',
    name: 'Phone link',
    state: p.on ? 'connected' : p.loggedIn ? 'off' : 'not_set',
    source: null,
    detail: `${p.on ? 'On' : 'Off'} · ${signIn}`,
    hint: p.loggedIn ? 'Turn it on with: stephen phone on (Ctrl-C or stephen phone off ends it)' : 'Sign in once with: stephen phone login, then: stephen phone on',
  };
}
