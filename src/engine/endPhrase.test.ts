import { describe, expect, it } from 'vitest';
import { endOfTalk, withoutEnd } from './endPhrase';

describe('phrase de fin', () => {
  it.each([
    ["j'ai payé 500 francs de zém j'ai fini", "j'ai payé 500 francs de zém"],
    ["Awa a versé 5000. C'est tout.", 'Awa a versé 5000.'],
    ["note 2000 de pain, voilà c'est tout merci", 'note 2000 de pain'],
    ["j'ai vendu 3 pagnes ok j'ai terminé Pito", "j'ai vendu 3 pagnes"],
    ["zém 500 et c'est tous", 'zém 500'],
    ["j'ai fini", ''],
  ])('%s', (said, rest) => expect(endOfTalk(said)).toBe(rest));
  it.each(["c'est tout ce que j'ai dépensé", "j'ai fini de payer Koffi", 'la dette de Koffi c\'est fini', "j'ai payé tout le monde", "en tout ça fait 5000", "j'ai fini mon crédit"])('ne termine pas : %s', (said) => expect(endOfTalk(said)).toBeNull());
  it('enlève une fin répétée', () => expect(withoutEnd("zém 500, j'ai fini, c'est tout")).toBe('zém 500'));
});
