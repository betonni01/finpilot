import { expect, it } from 'vitest';
import { alertLine, channelRows } from './Outing';
import type { Channels, Contact, ServerAlert } from '../sync/alerts';

const contact = { name: 'Awa' } as Contact;
const sent = (channels: Channels, p: Partial<ServerAlert> = {}) => alertLine({ key: 'k', at: 0, step: 'sent', server: { id: 1, status: 'active', at: '', closed_at: null, seen_at: null, position: null, channels, ...p } }).text;

it('n\'annonce jamais un envoi qui n\'a pas eu lieu', () => {
  for (const step of ['sending', 'waiting', 'refused', 'late', 'undoing', 'undone'] as const) expect(alertLine({ key: 'k', at: 0, step }).text).not.toMatch(/envoyée$|reçue/);
  expect(alertLine({ key: 'k', at: 0, step: 'waiting' }).text).toBe('Pas encore envoyée. On réessaie…');
  expect(sent({ app: { state: 'off' }, desk: { state: 'sent' }, email: { state: 'sending' } })).toMatch(/pas encore par ton contact/);
  expect(sent({ app: { state: 'sent' }, desk: { state: 'sent' } })).toBe('Alerte envoyée');
});
it('dit canal par canal ce qui est parti', () => {
  const rows = channelRows({ app: { state: 'off', why: 'not_accepted' }, desk: { state: 'sent' }, email: { state: 'failed' }, whatsapp: { state: 'off', why: 'not_ready' } }, contact, false);
  expect(rows.map((r) => r.tone)).toEqual(['off', 'ok', 'bad']);
  expect(rows.some((r) => /WhatsApp/.test(r.label))).toBe(false);
});
