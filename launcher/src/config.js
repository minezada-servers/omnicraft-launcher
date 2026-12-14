'use strict';
// Onde o launcher busca o modpack publicado pelo minezada-publicar.
module.exports = {
  packSource: process.env.MINEZADA_PACK_URL
    ? { url: process.env.MINEZADA_PACK_URL }
    : { github: { repo: 'stallum/minezada-modpack', branch: 'main', dir: 'pack' } },
  defaultMemoryMB: 4096,
  name: 'Minezada',
};
