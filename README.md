# Minezada Launcher

Launcher do servidor Minezada (Minecraft 1.21.1 + NeoForge 21.1.268) e o publicador
que leva as atualizações do modpack do PC do Artur para todos os jogadores.

```
PC do Artur (Prism)  --minezada-publicar-->  GitHub (stallum/minezada-modpack)
                                                  |
                     Minezada Launcher  <---------+  (confere e baixa a cada "Jogar")
```

## Para os jogadores

1. Baixe o launcher:
   - Windows: `Minezada-Launcher-Setup.exe`
   - Linux: `Minezada-Launcher.AppImage` (dê permissão: `chmod +x Minezada-Launcher.AppImage`;
     no Ubuntu 22.04+ pode ser preciso `sudo apt install libfuse2`)
2. Escolha seu nick e clique em **Jogar**. Na primeira vez ele baixa o Java 21, o Minecraft,
   o NeoForge e o modpack (uns 2 GB). Depois só baixa o que mudou.
3. Tem conta original da Microsoft? Instale o [Prism Launcher](https://prismlauncher.org/download/),
   entre com sua conta nele e use **Abrir no Prism**: o launcher cria a instância "Minezada"
   no Prism e mantém o modpack atualizado lá também.

Requisitos: 6 GB de RAM e 6 GB de disco livre. O launcher usa 4 GB para o jogo por padrão
(ajustável). Os arquivos ficam em `%APPDATA%\.minezada` (Windows) ou `~/.minezada` (Linux).

Mods que o jogador colocar por conta própria na pasta `mods` não são apagados. Configurações
alteradas pelo jogador só são sobrescritas quando o Artur publica uma nova versão daquele arquivo.

## Para o Artur: publicar uma atualização do modpack

1. Monte/atualize o modpack normalmente no Prism (instância "Minezada").
2. Rode `minezada-publicar.exe` (está nas Releases deste repositório).
   - Na primeira vez ele cria o `publicar.json` ao lado do programa: confira o caminho da
     `instancia` (ex.: `C:\Users\Artur\AppData\Roaming\PrismLauncher\instances\Minezada`) e
     preencha `servidor` com o IP (ex.: `jogar.minezada.com.br:25565`).
   - Depois ele pede um token do GitHub (Fine-grained token com acesso ao repositório
     `minezada-modpack`, permissão **Contents: Read and write**). Fica salvo no `publicar.json`;
     não compartilhe esse arquivo.
3. Pronto: na próxima vez que cada jogador clicar em Jogar, recebe a atualização.

O que é publicado: as pastas `mods`, `config`, `defaultconfigs`, `kubejs`, `resourcepacks`,
`shaderpacks` e `global_packs` (ajustável em `pastas` no `publicar.json`). Mods que existem no
Modrinth são baixados de lá; os outros (ex.: o mod do celular) vão junto no repositório.
Mods só de cliente (detectados pelo Modrinth, ou listados em `somente_cliente`) não vão para o
servidor. `.disabled` e logs são ignorados.

Para testar sem publicar: `minezada-publicar.exe -saida C:\teste-pack`.

## Atualizar os mods do servidor

No servidor (com Node 22): `node launcher/src/cli.js servidor --pasta /caminho/do/servidor`
baixa a mesma versão do modpack, só com o que é de servidor.

## Desenvolvimento

- `launcher/`: Electron. `npm ci && npm start`. Testes: `npm test`.
- `publicar/`: Go. `go build .`
- CI (`.github/workflows/ci.yml`): testes + teste completo que instala tudo do zero e abre o jogo.
- Release: crie uma tag `v1.0.1` (e mude `version` no `launcher/package.json`); o GitHub Actions
  gera o `.exe`, o `.AppImage` e o publicador. Os launchers instalados se atualizam sozinhos.

Downloads fixos (sempre a última versão):
- https://github.com/stallum/minezada-launcher/releases/latest/download/Minezada-Launcher-Setup.exe
- https://github.com/stallum/minezada-launcher/releases/latest/download/Minezada-Launcher.AppImage
