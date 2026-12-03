import { createStore } from '@/shared/store';
import { readStorage, writeStorage } from '@/shared/storage';
import { finishSchema, type Finish } from './finish';
import { prepareFilm } from './filmTextures';

const FINISH_KEY = 'pokeprint.deckFinish';

/** The finish previewed on the deck's cards: none, plain gloss, or one of the holo films. */
export const finishStore = createStore<Finish>(finishSchema.parse(readStorage(FINISH_KEY) ?? undefined), {
  // The chosen film's textures are drawn once, the first time a deck shows it.
  init: () => prepareFilm(finishStore.get()),
  onChange: (finish) => {
    writeStorage(FINISH_KEY, finish);
    prepareFilm(finish);
  },
});
