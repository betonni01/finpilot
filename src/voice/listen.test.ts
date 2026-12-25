import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_VOICE, listen, type ListenHandlers, type Until } from './speech';

/** Micro simulé : comme Android, l'écoute se ferme à chaque pause. */
type Mic = { on: boolean; onresult?: (e: unknown) => void; onend?: () => void; hear(t: string): void; end(): void };
let mic: Mic | null = null, opened = 0;
class FakeSR extends EventTarget {
  on = false; onresult?: (e: unknown) => void; onend?: () => void;
  start() { this.on = true; opened++; mic = this as unknown as Mic; this.dispatchEvent(new Event('start')); }
  end() { if (!this.on) return; this.on = false; this.dispatchEvent(new Event('end')); this.onend?.(); }
  stop() { this.end(); } abort() { this.end(); }
  hear(t: string) { const r = Object.assign([{ transcript: t }], { isFinal: true }); this.onresult?.({ resultIndex: 0, results: [r] }); }
}
const run = (u: Until) => { const h = { onFinal: vi.fn(), onError: vi.fn(), onAsleep: vi.fn(), onPartial: vi.fn() } satisfies ListenHandlers; const l = listen({ ...DEFAULT_VOICE, engine: 'browser' }, h, u)!; return { h, l }; };
const say = async (t: string, pause = 2000) => { mic!.hear(t); await vi.advanceTimersByTimeAsync(300); mic!.end(); await vi.advanceTimersByTimeAsync(pause); };

beforeEach(() => { vi.useFakeTimers(); opened = 0; mic = null; vi.stubGlobal('window', { SpeechRecognition: FakeSR }); vi.stubGlobal('navigator', { userAgent: 'Android', onLine: true }); });
afterEach(async () => { await vi.advanceTimersByTimeAsync(3000); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('Pito laisse finir', () => {
  it('garde une phrase dite en trois morceaux, puis la rend une seule fois à « j\'ai fini »', async () => {
    const { h } = run({ end: true });
    await vi.advanceTimersByTimeAsync(10);
    await say('hier j\'ai payé'); await say('cinq mille francs'); await say('de carburant');
    expect(h.onFinal).not.toHaveBeenCalled();
    await say('j\'ai fini');
    expect(h.onFinal).toHaveBeenCalledTimes(1);
    expect(h.onFinal.mock.calls[0][0]).toMatch(/^hier j'ai payé .*carburant$/);
    expect(opened).toBeGreaterThanOrEqual(4);
  });
  it('un long silence ne coupe pas et rien n\'est envoyé, même après une minute', async () => {
    const { h, l } = run({ end: true });
    await vi.advanceTimersByTimeAsync(10);
    await say('j\'ai payé 500 de zém', 30_000);
    expect(h.onFinal).not.toHaveBeenCalled(); expect(h.onAsleep).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(31_000);
    expect(h.onAsleep).toHaveBeenCalledTimes(1); expect(h.onFinal).not.toHaveBeenCalled();
    l.abort();
  });
  it('« c\'est tout ce que… » continue la phrase', async () => {
    const { h, l } = run({ end: true });
    await vi.advanceTimersByTimeAsync(10);
    mic!.hear('c\'est tout'); await vi.advanceTimersByTimeAsync(300);
    mic!.hear('c\'est tout ce que j\'ai dépensé');
    await vi.advanceTimersByTimeAsync(5000);
    expect(h.onFinal).not.toHaveBeenCalled();
    l.abort();
  });
  it('le bouton « J\'ai fini » rend ce qui a été dit', async () => {
    const { h, l } = run({ end: true });
    await vi.advanceTimersByTimeAsync(10);
    await say('zém 500'); l.stop(); await vi.advanceTimersByTimeAsync(1000);
    expect(h.onFinal).toHaveBeenCalledTimes(1);
  });
  it('un « oui » à une question de Pito part vite, sans phrase de fin', async () => {
    const { h } = run({ complete: (t) => t === 'oui' });
    await vi.advanceTimersByTimeAsync(10);
    mic!.hear('oui'); await vi.advanceTimersByTimeAsync(1200);
    expect(h.onFinal).toHaveBeenCalledTimes(1);
  });
  it('un début déjà entendu est repris devant la suite', async () => {
    const { h } = run({ end: true, seed: 'note 500 francs' });
    await vi.advanceTimersByTimeAsync(10);
    await say('de pain c\'est tout');
    expect(h.onFinal.mock.calls[0][0]).toBe('note 500 francs de pain');
  });
});
