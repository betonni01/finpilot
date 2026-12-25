/** Contact de confiance et alertes d'urgence, côté serveur (server/sync/alerts.py). */
import { api } from './sync';

export interface Place { lat: number; lon: number; accuracy: number; at: number }
type State = 'sent' | 'sending' | 'failed' | 'off';
export interface Channels { app?: { state: State; why?: string; push?: 'sent' | 'none' | 'failed' | 'sending' }; desk?: { state: State }; email?: { state: State; why?: string }; whatsapp?: { state: State; why?: string } }
export interface ServerAlert {
  id: number; status: 'active' | 'mistake' | 'safe'; at: string; closed_at: string | null; seen_at: string | null;
  position: { lat: number; lon: number; accuracy: number | null; at: string } | null;
  channels?: Channels; name?: string; phone?: string;
}
export interface Contact { my_name: string; name: string; phone: string; email: string; invite: string; app: string | null; app_name: string; app_push: boolean; email_ok: string | null; whatsapp_ok: string | null }
export interface Trust { contact: Contact | null; mail_ready: boolean; whatsapp_ready: boolean; watching: { id: number; name: string; whatsapp: boolean; since: string }[]; position_days: number; mail_sent?: boolean | null }
export type Close = 'mistake' | 'safe';

const post = (path: string, body: unknown, signal?: AbortSignal) => api(path, { method: 'POST', body: JSON.stringify(body), signal });
const place = (p: Place | null) => (p ? { lat: p.lat, lon: p.lon, accuracy: p.accuracy, age: Math.max(0, (Date.now() - p.at) / 1000) } : {});

export const getTrust = (): Promise<Trust> => api('/trust/');
export const saveContact = (c: { my_name: string; name: string; phone: string; email: string }): Promise<Trust> => api('/trust/', { method: 'PUT', body: JSON.stringify(c) });
export const dropContact = (): Promise<Trust> => api('/trust/', { method: 'DELETE' });
export const leaveTrust = (id: number): Promise<Trust> => post(`/trust/${id}/leave/`, {});
export const readInvite = (t: string): Promise<{ from: string; phone: string; accepted: boolean; whatsapp: boolean }> => api(`/trust/invite/${encodeURIComponent(t)}/`);
export const acceptInvite = (t: string, whatsapp: boolean) => post(`/trust/invite/${encodeURIComponent(t)}/`, { whatsapp });

export const pushAlert = (key: string, p: Place | null, signal?: AbortSignal): Promise<ServerAlert> => post('/alerts/', { key, ...place(p) }, signal);
export const readAlert = (id: number | string): Promise<ServerAlert> => api(`/alerts/${id}/`);
export const moveAlert = (id: number, p: Place): Promise<ServerAlert> => post(`/alerts/${id}/position/`, place(p));
export const closeAlert = (id: number, how: Close): Promise<ServerAlert> => post(`/alerts/${id}/close/`, { how });
export const cancelAlert = (key: string, how: Close): Promise<ServerAlert | { status: 'none' }> => post('/alerts/cancel/', { key, how });

export const mapLink = (p: { lat: number; lon: number }) => `https://www.google.com/maps/search/?api=1&query=${p.lat.toFixed(6)},${p.lon.toFixed(6)}`;
