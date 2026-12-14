'use strict';
// Onde o launcher busca o modpack publicado pelo omnicraft-publicar.
module.exports = {
  packSource: process.env.OMNICRAFT_PACK_URL
    ? { url: process.env.OMNICRAFT_PACK_URL }
    : { github: { repo: 'minezada-servers/omnicraft-modpack', branch: 'pack', dir: '' } },
  defaultMemoryMB: 4096,
  name: 'OmniCraft',
};
