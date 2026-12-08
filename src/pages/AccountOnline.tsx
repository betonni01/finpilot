import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge, Button, Card, Field, Input, Select, Table, td, Toggle, useUI } from '../ui/ui';
import { api, passwordProof } from '../sync/sync';
import { hashPin, updateSettings } from '../db/repo';

type Profile = { phone: string; phone_verified: boolean; email_verified: boolean; country: string; notify_email: boolean; notify_sms: boolean; notify_app: boolean; offers_app: boolean; offers_email: boolean; offers_sms: boolean; pin_reset_until: string | null; status: string };
type Session = { jti: string; device: string; ip: string; last_seen: string; revoked: boolean };

export default function AccountOnline() {
  const ui = useUI();
  const [p, setP] = useState<Profile | null>(null);
  const [countries, setCountries] = useState<{ code: string; name: string }[]>([]);
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [sessions, setSessions] = useState<Session[]>([]);
  const [pin, setPin] = useState('');
  const [off, setOff] = useState(false);
  const load = async () => {
    const [me, cat, ses] = await Promise.all([api('/auth/profile/'), api('/billing/catalog/'), api('/auth/sessions/')]);
    setP(me); setPhone(me.phone || ''); setCountries(cat.countries); setSessions(ses.sessions);
  };
  useEffect(() => { load().catch(() => setOff(true)); }, []);
  if (off) return <Card title="Compte en ligne"><p className="text-sm text-slate-500">Connecte-toi dans Synchronisation pour vérifier ton adresse, ton numéro et tes sessions.</p></Card>;
  if (!p) return null;
  const savePhone = async () => { try { setP(await api('/auth/profile/', { method: 'PATCH', body: JSON.stringify({ phone, country: p.country }) })); ui.toast('Coordonnées enregistrées'); } catch (e) { ui.toast((e as Error).message, 'err'); } };
  const send = async (path: string) => { try { const r = await api(path, { method: 'POST', body: '{}' }); ui.toast(r.dev_code ? `Code d'essai : ${r.dev_code}` : r.sent === false && r.detail ? r.detail : 'Code envoyé', 'info'); } catch (e) { ui.toast((e as Error).message, 'err'); } };
  const confirm = async (path: string) => { try { setP(await api(path, { method: 'POST', body: JSON.stringify({ code }) })); setCode(''); ui.toast('Vérifié'); } catch (e) { ui.toast((e as Error).message, 'err'); } };
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Vérification" subtitle="Elle sert à récupérer le compte. Elle n'ouvre pas le coffre.">
        <div className="space-y-3 text-sm">
          <div className="flex items-center justify-between"><span>Adresse e-mail</span>{p.email_verified ? <Badge tone="green">Vérifiée</Badge> : <Button size="sm" onClick={() => send('/auth/verify-email/')}>Envoyer un code</Button>}</div>
          {!p.email_verified && <div className="flex gap-2"><Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Code" /><Button onClick={() => confirm('/auth/verify-email/confirm/')}>Valider</Button></div>}
          <Field label="Téléphone"><Input value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
          <Field label="Pays"><Select value={p.country || 'CI'} onChange={(e) => setP({ ...p, country: e.target.value })} options={countries.map((c) => ({ value: c.code, label: c.name }))} /></Field>
          <div className="flex flex-wrap gap-2"><Button onClick={savePhone}>Enregistrer</Button>{!p.phone_verified && <Button onClick={() => send('/auth/verify-phone/')}>Vérifier le numéro</Button>}</div>
          {!p.phone_verified && <div className="flex gap-2"><Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Code SMS" /><Button onClick={() => confirm('/auth/verify-phone/confirm/')}>Valider le SMS</Button></div>}
          <p className="text-xs text-slate-500">Le mot de passe oublié peut partir par e-mail, ou par SMS si le numéro est vérifié. Le changement de mot de passe ferme les autres sessions.</p>
        </div>
      </Card>
      <Card title="Notifications du compte" subtitle="Confirmations, échéances d'abonnement et alertes de sécurité. Pas de prospection.">
        <div className="space-y-3">
          <Toggle checked={p.notify_email} onChange={async (v) => setP(await api('/auth/profile/', { method: 'PATCH', body: JSON.stringify({ notify_email: v }) }))} label="E-mail" />
          <Toggle checked={p.notify_sms} onChange={async (v) => { try { setP(await api('/auth/profile/', { method: 'PATCH', body: JSON.stringify({ notify_sms: v }) })); } catch (e) { ui.toast((e as Error).message, 'err'); } }} label="SMS (numéro vérifié)" />
          <Toggle checked={p.notify_app} onChange={async (v) => setP(await api('/auth/profile/', { method: 'PATCH', body: JSON.stringify({ notify_app: v }) }))} label="Dans l'application" />
          <p className="text-xs text-slate-500">État du compte : {p.status === 'active' ? 'actif' : p.status}.</p>
        </div>
      </Card>
      <Card title="Offres et nouveautés" subtitle="Promotions et nouveautés de FinPilot, envoyées par le service client MINIYI. Au plus une par jour, jamais de données partagées.">
        <div className="space-y-3">
          <Toggle checked={p.offers_app} onChange={async (v) => setP(await api('/auth/profile/', { method: 'PATCH', body: JSON.stringify({ offers_app: v }) }))} label="Dans l'application" />
          <Toggle checked={p.offers_email} onChange={async (v) => setP(await api('/auth/profile/', { method: 'PATCH', body: JSON.stringify({ offers_email: v }) }))} label="Par e-mail" />
          <Toggle checked={p.offers_sms} onChange={async (v) => { try { setP(await api('/auth/profile/', { method: 'PATCH', body: JSON.stringify({ offers_sms: v }) })); } catch (e) { ui.toast((e as Error).message, 'err'); } }} label="Par SMS (numéro vérifié)" />
          <p className="text-xs text-slate-500">Tu peux changer d'avis à tout moment. Chaque e-mail d'offre a aussi un lien pour arrêter.</p>
        </div>
      </Card>
      <Card title="Sessions" subtitle="Ferme un appareil que tu ne reconnais pas.">
        <Table head={['Appareil', 'Adresse', 'Vu', '']}>{sessions.map((s) => <tr key={s.jti}><td className={td + ' max-w-[220px] truncate text-xs'}>{s.device || 'Inconnu'}</td><td className={td + ' text-xs'}>{s.ip || '-'}</td><td className={td + ' text-xs'}>{new Date(s.last_seen).toLocaleString('fr-FR')}</td><td className={td}>{s.revoked ? <Badge>Fermée</Badge> : <Button size="sm" variant="ghost" onClick={async () => { await api(`/auth/sessions/${s.jti}/revoke/`, { method: 'POST', body: '{}' }); load(); }}>Fermer</Button>}</td></tr>)}</Table>
      </Card>
      <Card title="Code PIN perdu" subtitle="Le serveur n'a jamais le code. Il autorise seulement, pendant 15 minutes, d'en enregistrer un nouveau sur cet appareil.">
        {p.pin_reset_until ? <div className="space-y-2"><Badge tone="green">Autorisation jusqu'à {new Date(p.pin_reset_until).toLocaleTimeString('fr-FR')}</Badge><Field label="Nouveau code"><Input inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))} /></Field><Button variant="primary" onClick={async () => { if (pin.length < 4) return ui.toast('4 chiffres minimum', 'err'); const h = await hashPin(pin); await updateSettings({ pinHash: h.hash, pinSalt: h.salt }, 'Code PIN renouvelé'); setPin(''); ui.toast('Nouveau code PIN enregistré'); }}>Enregistrer le nouveau PIN</Button></div> : <Button onClick={async () => { try { const r = await api('/auth/pin-reset/', { method: 'POST', body: JSON.stringify({ channel: 'email' }) }); const entered = window.prompt(r.dev_code ? `Code d'essai : ${r.dev_code}` : 'Code reçu par e-mail'); if (!entered) return; setP(await api('/auth/pin-reset/confirm/', { method: 'POST', body: JSON.stringify({ code: entered }) })); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Demander une autorisation</Button>}
      </Card>
      <Card title="Assistance">
        <p className="mb-2 text-sm text-slate-500">Écris ou envoie un vocal au service client, avec des captures si besoin. Tes demandes et les réponses sont dans Aide et contact.</p>
        <Link to="/aide" className="inline-flex h-10 items-center rounded-xl bg-brand-600 px-4 text-sm font-bold text-white">Contact et assistance</Link>
      </Card>
      <Card title="Fermeture du compte">
        <p className="mb-2 text-xs text-slate-500">La demande est traitée par l'administration. L'anonymisation efface le coffre synchronisé et conserve les pièces comptables sans ton identité.</p>
        <Button variant="danger" onClick={async () => { const password = window.prompt('Mot de passe du compte pour confirmer') || ''; if (!password) return; try { await api('/account/requests/', { method: 'POST', body: JSON.stringify({ kind: 'deletion', password: await passwordProof(password), note: 'Demande depuis l\'application' }) }); ui.toast('Demande transmise'); } catch (e) { ui.toast((e as Error).message, 'err'); } }}>Demander la suppression</Button>
      </Card>
    </div>
  );
}
