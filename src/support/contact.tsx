/** Page contact publique de MINIYI : chaque appli MINIYI y renvoie ses clients (…/contact.html?produit=covoiturage).
 *  La demande arrive dans le service client, rangée sous son produit ; la réponse part par e-mail. */
import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import '../index.css';
import '../portals.css';
import logo from '../assets/miniyi-logo.webp';
import { publicApi } from '../admin/session';

type Product = { code: string; name: string };
const field = 'w-full rounded-xl border border-slate-300 bg-white px-3.5 py-3 text-base text-slate-900 outline-none transition focus:border-sky-500 focus:ring-4 focus:ring-sky-500/15';

function Contact() {
  const wanted = new URLSearchParams(location.search).get('produit') ?? '';
  const [products, setProducts] = useState<Product[]>([]);
  const [product, setProduct] = useState(wanted);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [message, setMessage] = useState('');
  const [trap, setTrap] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState<number | null>(null);
  useEffect(() => { publicApi('/contact/').then((r) => setProducts(r.products.filter((p: Product) => p.code !== 'miniyi'))).catch(() => setProducts([])); }, []);
  const fixed = products.find((p) => p.code === wanted);
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    if (name.trim().length < 2) return setErr('Écris ton nom.');
    if (!email.trim() && !phone.trim()) return setErr('Donne ton e-mail ou ton numéro pour qu’on puisse te répondre.');
    if (message.trim().length < 10) return setErr('Décris ton problème en quelques mots.');
    setBusy(true);
    try {
      const r = await publicApi('/contact/', { method: 'POST', body: JSON.stringify({ product, name, email, phone, message, website: trap }) });
      setDone(r.id);
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <main className="min-h-dvh bg-slate-100 text-slate-900">
      <header className="bg-black px-5 pb-16 pt-8 text-center text-white">
        <img src={logo} alt="MINIYI TECHNOLOGIES" className="mx-auto h-16 w-auto sm:h-20" />
        <h1 className="mt-5 text-2xl font-extrabold sm:text-3xl">Écrire au service client</h1>
        <p className="mx-auto mt-2 max-w-md text-sm text-slate-300">{fixed ? `Une question ou un souci avec ${fixed.name} ? ` : 'Une question ou un souci avec une appli MINIYI ? '}Un agent te répond, en général dans la journée.</p>
      </header>
      <div className="mx-auto -mt-10 max-w-lg px-4 pb-10">
        <div className="rounded-3xl bg-white p-5 shadow-xl shadow-slate-900/10 sm:p-7">
          {done ? (
            <div className="py-6 text-center">
              <p className="text-4xl">✅</p>
              <h2 className="mt-3 text-xl font-bold">Message bien reçu</h2>
              <p className="mt-2 text-slate-600">Demande n° <b>{done}</b>. {email ? <>Nous te répondons à <b>{email}</b>. Pour ajouter une précision, réponds simplement à notre e-mail.</> : <>Nous te recontactons au <b>{phone}</b>.</>}</p>
              <button className="mt-6 rounded-xl bg-slate-900 px-5 py-3 font-semibold text-white" onClick={() => { setDone(null); setMessage(''); }}>Écrire un autre message</button>
            </div>
          ) : (
            <form onSubmit={send} className="space-y-4" noValidate>
              {!fixed && products.length > 1 && (
                <label className="block"><span className="mb-1.5 block text-sm font-semibold">Quelle appli ?</span>
                  <select className={field} value={product} onChange={(e) => setProduct(e.target.value)}>
                    <option value="">Je ne sais pas / autre</option>
                    {products.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
                  </select>
                </label>
              )}
              <label className="block"><span className="mb-1.5 block text-sm font-semibold">Ton nom</span><input className={field} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={80} /></label>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block"><span className="mb-1.5 block text-sm font-semibold">E-mail</span><input className={field} type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder="toi@exemple.com" /></label>
                <label className="block"><span className="mb-1.5 block text-sm font-semibold">Téléphone (WhatsApp)</span><input className={field} type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" placeholder="+229 01 …" /></label>
              </div>
              <p className="-mt-2 text-xs text-slate-500">L’un des deux suffit. La réponse arrive par e-mail ; sans e-mail, on te contacte sur WhatsApp.</p>
              <label className="block"><span className="mb-1.5 block text-sm font-semibold">Ton message</span><textarea className={field} rows={5} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={4000} placeholder="Explique ce qui se passe : ce que tu faisais, le message affiché, ton téléphone…" /></label>
              <label className="hidden" aria-hidden="true">Ne pas remplir<input tabIndex={-1} autoComplete="off" value={trap} onChange={(e) => setTrap(e.target.value)} /></label>
              {err && <p role="alert" className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-sm font-medium text-rose-700">{err}</p>}
              <button type="submit" disabled={busy} className="w-full rounded-xl bg-sky-600 py-3.5 text-base font-bold text-white shadow-lg shadow-sky-600/25 transition hover:bg-sky-700 disabled:opacity-60">{busy ? 'Envoi…' : 'Envoyer'}</button>
              <p className="text-center text-xs text-slate-500">Tes coordonnées servent seulement à te répondre.</p>
            </form>
          )}
        </div>
        <p className="mt-6 text-center text-xs text-slate-500">© MINIYI TECHNOLOGIES</p>
      </div>
    </main>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><Contact /></React.StrictMode>);
