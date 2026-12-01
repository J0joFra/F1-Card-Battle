import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { ApiError, callGame } from '../lib/api';
import { LEAGUES, leagueOf } from '../game/ranked';
import { ONLINE_MS } from '../server/pvp';
import type { AdminPlayer } from '../server/types';

/*
 * Pagina admin (indirizzo del sito + #admin): chi è online adesso e chi ha giocato nelle ultime 24 ore.
 * I dati li dà il server solo agli account amministratori (ADMIN_ACCOUNTS nella Edge Function "game").
 * Su un browser nuovo si entra con username e codice di recupero del proprio account.
 */
const LEAGUE_LABEL: Record<string, string> = { okj: 'OK-Junior', ok: 'OK', kz: 'KZ', f4: 'F4', fr: 'Regional', f3: 'F3', f2: 'F2', f1: 'F1' };
const STATUS: Record<NonNullable<AdminPlayer['status']>, string> = { queue: '⏳ In coda Ranked', ranked: '🏁 In gara Ranked', friend: '🤝 Sfida tra amici' };

function ago(ms: number) {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s fa`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min fa`;
  return `${Math.round(m / 60)} h fa`;
}

async function ensureSession() {
  const { data } = await supabase.auth.getSession();
  if (data.session) return;
  const { error } = await supabase.auth.signInAnonymously();
  if (error) throw error;
}

export default function AdminPage() {
  const [players, setPlayers] = useState<AdminPlayer[] | null>(null);
  const [need, setNeed] = useState<'login' | 'forbidden' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [user, setUser] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [, tick] = useState(0);

  const load = useCallback(async () => {
    try {
      await ensureSession();
      const r = await callGame({ action: 'admin_players' });
      setPlayers(r.adminPlayers ?? []);
      setNeed(null);
      setError(null);
    } catch (e) {
      const c = e instanceof ApiError ? e.code : 'network';
      if (c === 'forbidden') setNeed(players === null ? 'login' : 'forbidden');
      else if (c === 'no_profile') setNeed('login');
      else setError(c);
    }
  }, [players]);

  useEffect(() => {
    document.title = 'Driver Clash · Admin';
    (window as Window & { __introReady?: () => void }).__introReady?.(); // toglie l'animazione di apertura
    // "indietro" (o un link senza #admin): si torna al gioco
    const back = () => {
      if (window.location.hash !== '#admin') window.location.reload();
    };
    window.addEventListener('hashchange', back);
    void load();
    const id = setInterval(() => {
      void load();
      tick((n) => n + 1);
    }, 15_000);
    return () => {
      clearInterval(id);
      window.removeEventListener('hashchange', back);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function login(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await ensureSession();
      await callGame({ action: 'login', username: user.trim(), code: code.trim() });
      setPlayers(null);
      const r = await callGame({ action: 'admin_players' });
      setPlayers(r.adminPlayers ?? []);
      setNeed(null);
    } catch (err) {
      const c = err instanceof ApiError ? err.code : 'network';
      setNeed(c === 'forbidden' ? 'forbidden' : 'login');
      setError(c === 'forbidden' ? null : c === 'bad_login' ? 'Username o codice sbagliati' : c);
    } finally {
      setBusy(false);
    }
  }

  const now = Date.now();
  const online = players?.filter((p) => now - p.lastSeen <= ONLINE_MS) ?? [];
  const recent = players?.filter((p) => now - p.lastSeen > ONLINE_MS) ?? [];

  return (
    <div className="adm">
      <header className="adm-head">
        <img src="./logo.png" alt="" width={40} height={40} />
        <div>
          <h1>Admin</h1>
          <small>Driver Clash · si aggiorna ogni 15 s</small>
        </div>
        <button className="btn ghost small" onClick={() => void load()}>
          Aggiorna
        </button>
        <button
          className="btn ghost small"
          onClick={() => {
            history.replaceState(null, '', window.location.pathname + window.location.search);
            window.location.reload();
          }}
        >
          Gioco
        </button>
      </header>

      {need === 'login' && (
        <form className="adm-card adm-login" onSubmit={login}>
          <b>Entra con il tuo account admin</b>
          <small>Username e codice di recupero, come per riprendere l'account su un altro telefono.</small>
          <input className="pr-input" placeholder="username" value={user} onChange={(e) => setUser(e.target.value)} autoCapitalize="none" autoCorrect="off" />
          <input className="pr-input" placeholder="codice di recupero" value={code} onChange={(e) => setCode(e.target.value)} autoCapitalize="characters" autoCorrect="off" />
          <button className="btn primary block" disabled={busy || !user.trim() || !code.trim()}>
            {busy ? '…' : 'Entra'}
          </button>
        </form>
      )}
      {need === 'forbidden' && <p className="adm-card adm-err">Questo account non è amministratore.</p>}
      {error && <p className="adm-card adm-err">Errore: {error}</p>}

      {players && (
        <>
          <div className="adm-stats">
            <div>
              <b className="adm-green">{online.length}</b>
              <small>online ora</small>
            </div>
            <div>
              <b>{online.filter((p) => p.status).length}</b>
              <small>in coda o in gara</small>
            </div>
            <div>
              <b>{players.length}</b>
              <small>nelle ultime 24 ore</small>
            </div>
          </div>
          <PlayerList title="🟢 Online ora" list={online} empty="Nessuno online in questo momento" />
          <PlayerList title="🕘 Ultime 24 ore" list={recent} empty="Nessun altro nelle ultime 24 ore" />
        </>
      )}
    </div>
  );
}

function PlayerList({ title, list, empty }: { title: string; list: AdminPlayer[]; empty: string }) {
  return (
    <section className="adm-card">
      <h2>
        {title} <small>({list.length})</small>
      </h2>
      {list.length === 0 && <small className="muted">{empty}</small>}
      <ul className="adm-list">
        {list.map((p) => (
          <li key={p.id}>
            <div className="adm-name">
              <b>{p.nickname ?? 'senza profilo'}</b>
              {p.username && <small>@{p.username}</small>}
            </div>
            <div className="adm-meta">
              <span>{LEAGUE_LABEL[LEAGUES[leagueOf(p.points)].id]} · {p.points} pt</span>
              <span>
                {p.wins}V {p.losses}S · {p.cards} carte
              </span>
            </div>
            <div className="adm-when">
              {p.status && <span className={`adm-status ${p.status}`}>{STATUS[p.status]}</span>}
              <small>{ago(p.lastSeen)}</small>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
