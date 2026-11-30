import assert from 'node:assert/strict';
import test, { mock } from 'node:test';
import { Innertube } from 'youtubei.js';
import { getArtistPage } from './artist.mjs';
import { initYoutube } from './client.mjs';

// Canal sin música (sin canciones ni lanzamientos): la página usa los vídeos y el perfil del canal.
function fakeInnertube({ channelFails }) {
  const state = { channelCalls: 0 };
  const artist = {
    header: { title: { text: 'Canal de prueba' }, thumbnail: [{ url: 'https://i.example/x.jpg', width: 100, height: 100 }] },
    sections: [{ type: 'MusicCarouselShelf', header: { title: { text: 'Videos' } }, contents: [{ item_type: 'video', id: 'aaaaaaaaaaa', title: 'Del carrusel' }] }],
  };
  const channel = {
    has_playlists: false,
    getVideos: async () => ({ videos: [{ id: 'bbbbbbbbbbb', title: { text: 'Del canal' }, duration: { seconds: 60, text: '1:00' } }], has_continuation: false }),
  };
  return {
    state,
    music: { getArtist: async () => artist },
    getChannel: async () => {
      state.channelCalls += 1;
      if (channelFails()) throw new Error('429 de prueba');
      return channel;
    },
  };
}

test('si falla el canal se sirve la página con el carrusel y NO se guarda en caché', async (t) => {
  let failing = true;
  const fake = fakeInnertube({ channelFails: () => failing });
  t.mock.method(Innertube, 'create', async () => fake);
  t.mock.method(console, 'log', () => {});
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'error', () => {});
  await initYoutube(1e9);

  const first = await getArtistPage('UCfalla0000000000000000');
  assert.equal(first.page.kind, 'channel', 'no debe reventar toda la página');
  assert.deepEqual(first.page.topSongs.map((song) => song.id), ['aaaaaaaaaaa'], 'con el canal caído quedan los vídeos del carrusel');

  failing = false;
  const second = await getArtistPage('UCfalla0000000000000000');
  assert.ok(fake.state.channelCalls >= 2, 'el fallo anterior no se cachea: se vuelve a pedir el canal');
  assert.deepEqual(second.page.topSongs.map((song) => song.id), ['bbbbbbbbbbb']);
});