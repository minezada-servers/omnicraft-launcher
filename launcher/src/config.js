'use strict';
// Onde o launcher busca o modpack publicado pelo omnicraft-publicar.
module.exports = {
  packSource: process.env.OMNICRAFT_PACK_URL
    ? { url: process.env.OMNICRAFT_PACK_URL }
    : { github: { repo: 'stallum/omnicraft-modpack', branch: 'main', dir: 'pack' } },
  defaultMemoryMB: 4096,
  name: 'OmniCraft',
};
