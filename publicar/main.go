// omnicraft-publicar: lê a instância do Prism no PC do Artur, gera o modpack no
// formato packwiz e publica no GitHub. Os jogadores recebem a atualização na
// próxima vez que abrirem o launcher.
package main

import (
	"bufio"
	"bytes"
	"crypto/sha1"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"
)

type Config struct {
	Instancia      string   `json:"instancia"`
	Repositorio    string   `json:"repositorio"`
	Branch         string   `json:"branch"`
	PastaNoRepo    string   `json:"pasta_no_repo"`
	Nome           string   `json:"nome"`
	Servidor       string   `json:"servidor"`
	Pastas         []string `json:"pastas"`
	Ignorar        []string `json:"ignorar"`
	SomenteCliente []string `json:"somente_cliente"`
	SomenteServ    []string `json:"somente_servidor"`
	Token          string   `json:"token,omitempty"`
}

var defaultConfig = Config{
	Instancia:      `C:\Users\SEU_USUARIO\AppData\Roaming\PrismLauncher\instances\OmniCraft`,
	Repositorio:    "minezada-servers/omnicraft-modpack",
	Branch:         "main",
	PastaNoRepo:    "pack",
	Nome:           "OmniCraft",
	Servidor:       "",
	Pastas:         []string{"mods", "config", "defaultconfigs", "kubejs", "resourcepacks", "shaderpacks", "global_packs", "patchouli_books"},
	Ignorar:        []string{"*.pw.toml", "*.disabled", "*.log", ".DS_Store", "Thumbs.db", "*.bak"},
	SomenteCliente: []string{},
	SomenteServ:    []string{},
}

type file struct {
	rel  string // caminho dentro do pack, com "/"
	data []byte
	meta bool // .pw.toml
}

func exeDir() string {
	exe, err := os.Executable()
	if err != nil {
		return "."
	}
	return filepath.Dir(exe)
}

func fatal(format string, a ...any) {
	fmt.Fprintf(os.Stderr, "\nERRO: "+format+"\n", a...)
	pause()
	os.Exit(1)
}

var noPause bool

func pause() {
	if noPause {
		return
	}
	fmt.Print("\nPressione Enter para fechar...")
	bufio.NewReader(os.Stdin).ReadString('\n')
}

func main() {
	cfgPath := flag.String("config", filepath.Join(exeDir(), "publicar.json"), "arquivo de configuração")
	outDir := flag.String("saida", "", "gera o pack nesta pasta local em vez de publicar no GitHub (teste)")
	msg := flag.String("mensagem", "", "descrição da atualização")
	flag.BoolVar(&noPause, "sem-pausa", false, "não esperar Enter no final")
	jogo := flag.String("jogo", "", "usa esta pasta do jogo direto (sem instância do Prism); exige -minecraft e -neoforge")
	mcFlag := flag.String("minecraft", "1.21.1", "versão do Minecraft (com -jogo)")
	neoFlag := flag.String("neoforge", "21.1.268", "versão do NeoForge (com -jogo)")
	flag.Parse()

	fmt.Println("=== OmniCraft - Publicar atualização do modpack ===")

	var cfg Config
	var err error
	if _, statErr := os.Stat(*cfgPath); statErr != nil && *jogo != "" {
		cfg = defaultConfig // modo automático (GitHub Actions) sem publicar.json
	} else if cfg, err = loadConfig(*cfgPath); err != nil {
		fatal("%v", err)
	}

	var inst instance
	if *jogo != "" {
		inst = instance{gameDir: *jogo, mc: *mcFlag, neoforge: *neoFlag}
	} else {
		inst, err = readInstance(cfg.Instancia)
		if err != nil {
			fatal("%v", err)
		}
	}
	fmt.Printf("Instância: %s\nMinecraft %s, NeoForge %s\n", inst.gameDir, inst.mc, inst.neoforge)

	files, err := scan(cfg, inst.gameDir)
	if err != nil {
		fatal("lendo arquivos da instância: %v", err)
	}
	fmt.Printf("%d arquivos encontrados.\n", len(files))

	files, err = convertModrinth(cfg, files)
	if err != nil {
		fatal("consultando o Modrinth: %v", err)
	}

	version := time.Now().Format("2006.01.02-1504")
	packFiles := buildPack(cfg, inst, files, version)

	if *outDir != "" {
		if err := writeLocal(*outDir, packFiles); err != nil {
			fatal("%v", err)
		}
		fmt.Printf("\nPack gerado em %s (versão %s).\n", *outDir, version)
		pause()
		return
	}

	token := cfg.Token
	if token == "" {
		token = os.Getenv("OMNICRAFT_GITHUB_TOKEN")
	}
	if token == "" {
		token = askToken(*cfgPath, cfg)
	}
	commitMsg := "Modpack " + version
	if *msg != "" {
		commitMsg += ": " + *msg
	}
	gh := &github{token: token, repo: cfg.Repositorio, branch: cfg.Branch}
	changed, err := gh.publish(cfg.PastaNoRepo, packFiles, commitMsg)
	if err != nil {
		fatal("publicando no GitHub: %v", err)
	}
	if changed == 0 {
		fmt.Println("\nNada mudou desde a última publicação. Nada foi enviado.")
	} else {
		fmt.Printf("\nPublicado! Versão %s (%d arquivos alterados).\n", version, changed)
		fmt.Println("Os jogadores recebem a atualização ao abrir o launcher (pode levar até 5 minutos para propagar).")
	}
	pause()
}

func loadConfig(p string) (Config, error) {
	b, err := os.ReadFile(p)
	if errors.Is(err, fs.ErrNotExist) {
		cfg := defaultConfig
		// tenta achar a instância do Prism automaticamente
		if appdata := os.Getenv("APPDATA"); appdata != "" {
			cfg.Instancia = filepath.Join(appdata, "PrismLauncher", "instances", "OmniCraft")
		}
		out, _ := json.MarshalIndent(cfg, "", "  ")
		if werr := os.WriteFile(p, out, 0o644); werr != nil {
			return cfg, werr
		}
		return cfg, fmt.Errorf("criei o arquivo de configuração %s.\nAbra ele no Bloco de Notas, confira o caminho da \"instancia\" do Prism e rode de novo", p)
	}
	if err != nil {
		return Config{}, err
	}
	cfg := defaultConfig
	if err := json.Unmarshal(b, &cfg); err != nil {
		return cfg, fmt.Errorf("%s inválido: %v", p, err)
	}
	if cfg.Branch == "" {
		cfg.Branch = "main"
	}
	return cfg, nil
}

func askToken(cfgPath string, cfg Config) string {
	fmt.Println("\nPrimeira publicação: cole um token do GitHub com permissão de escrita no repositório")
	fmt.Println("(github.com > Settings > Developer settings > Fine-grained tokens, permissão Contents: Read and write).")
	fmt.Print("Token: ")
	line, _ := bufio.NewReader(os.Stdin).ReadString('\n')
	t := strings.TrimSpace(line)
	if t == "" {
		fatal("nenhum token informado")
	}
	cfg.Token = t
	out, _ := json.MarshalIndent(cfg, "", "  ")
	_ = os.WriteFile(cfgPath, out, 0o600)
	return t
}

type instance struct {
	gameDir, mc, neoforge string
}

func readInstance(dir string) (instance, error) {
	var in instance
	b, err := os.ReadFile(filepath.Join(dir, "mmc-pack.json"))
	if err != nil {
		return in, fmt.Errorf("não achei a instância do Prism em %s (falta mmc-pack.json). Confira \"instancia\" no publicar.json", dir)
	}
	var mp struct {
		Components []struct {
			UID     string `json:"uid"`
			Version string `json:"version"`
		} `json:"components"`
	}
	if err := json.Unmarshal(b, &mp); err != nil {
		return in, fmt.Errorf("mmc-pack.json inválido: %v", err)
	}
	for _, c := range mp.Components {
		switch c.UID {
		case "net.minecraft":
			in.mc = c.Version
		case "net.neoforged":
			in.neoforge = c.Version
		}
	}
	if in.mc == "" || in.neoforge == "" {
		return in, fmt.Errorf("a instância precisa ter Minecraft e NeoForge (achei minecraft=%q neoforge=%q)", in.mc, in.neoforge)
	}
	for _, g := range []string{"minecraft", ".minecraft"} {
		p := filepath.Join(dir, g)
		if st, err := os.Stat(p); err == nil && st.IsDir() {
			in.gameDir = p
			return in, nil
		}
	}
	return in, fmt.Errorf("não achei a pasta minecraft dentro de %s", dir)
}

func globMatch(patterns []string, rel string) bool {
	base := path.Base(rel)
	for _, p := range patterns {
		if ok, _ := path.Match(p, base); ok {
			return true
		}
		if ok, _ := path.Match(p, rel); ok {
			return true
		}
	}
	return false
}

func scan(cfg Config, gameDir string) ([]file, error) {
	var out []file
	for _, top := range cfg.Pastas {
		root := filepath.Join(gameDir, top)
		if _, err := os.Stat(root); err != nil {
			continue
		}
		err := filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if d.IsDir() {
				if d.Name() == ".index" || d.Name() == ".git" {
					return filepath.SkipDir // metadados internos do Prism
				}
				return nil
			}
			rel, _ := filepath.Rel(gameDir, p)
			rel = filepath.ToSlash(rel)
			if globMatch(cfg.Ignorar, rel) {
				return nil
			}
			data, err := os.ReadFile(p)
			if err != nil {
				return err
			}
			out = append(out, file{rel: rel, data: data})
			return nil
		})
		if err != nil {
			return nil, err
		}
	}
	return out, nil
}

var slugRe = regexp.MustCompile(`[^a-z0-9._-]+`)

func convertModrinth(cfg Config, files []file) ([]file, error) {
	// só arquivos .jar/.zip nas pastas de conteúdo são candidatos
	byHash := map[string]int{}
	var hashes []string
	for i, f := range files {
		ext := strings.ToLower(path.Ext(f.rel))
		top := strings.SplitN(f.rel, "/", 2)[0]
		if !(ext == ".jar" || (ext == ".zip" && (top == "resourcepacks" || top == "shaderpacks"))) {
			continue
		}
		h := sha1.Sum(f.data)
		hs := hex.EncodeToString(h[:])
		byHash[hs] = i
		hashes = append(hashes, hs)
	}
	if len(hashes) == 0 {
		return files, nil
	}
	fmt.Printf("Procurando %d mods/pacotes no Modrinth...\n", len(hashes))
	versions, err := modrinthVersionFiles(hashes)
	if err != nil {
		return nil, err
	}
	var projectIDs []string
	seen := map[string]bool{}
	for _, v := range versions {
		if !seen[v.ProjectID] {
			seen[v.ProjectID] = true
			projectIDs = append(projectIDs, v.ProjectID)
		}
	}
	projects, err := modrinthProjects(projectIDs)
	if err != nil {
		return nil, err
	}

	usedNames := map[string]bool{}
	found := 0
	for hs, v := range versions {
		i, ok := byHash[hs]
		if !ok {
			continue
		}
		f := files[i]
		var dl *mrFile
		for k := range v.Files {
			if v.Files[k].Hashes["sha1"] == hs {
				dl = &v.Files[k]
			}
		}
		if dl == nil || dl.URL == "" {
			continue
		}
		proj := projects[v.ProjectID]
		title := proj.Title
		if title == "" {
			title = path.Base(f.rel)
		}
		side := sideOf(proj.ClientSide, proj.ServerSide)
		if globMatch(cfg.SomenteCliente, f.rel) {
			side = "client"
		} else if globMatch(cfg.SomenteServ, f.rel) {
			side = "server"
		}
		hashFmt, hash := "sha1", hs
		if s := dl.Hashes["sha512"]; s != "" {
			hashFmt, hash = "sha512", s
		}
		slug := proj.Slug
		if slug == "" {
			slug = strings.TrimSuffix(path.Base(f.rel), path.Ext(f.rel))
		}
		slug = slugRe.ReplaceAllString(strings.ToLower(slug), "-")
		dir := path.Dir(f.rel)
		name := path.Join(dir, slug+".pw.toml")
		for n := 2; usedNames[name]; n++ {
			name = path.Join(dir, fmt.Sprintf("%s-%d.pw.toml", slug, n))
		}
		usedNames[name] = true

		var b bytes.Buffer
		fmt.Fprintf(&b, "name = %s\nfilename = %s\nside = %s\n\n", q(title), q(path.Base(f.rel)), q(side))
		fmt.Fprintf(&b, "[download]\nurl = %s\nhash-format = %s\nhash = %s\n\n", q(dl.URL), q(hashFmt), q(hash))
		fmt.Fprintf(&b, "[update]\n[update.modrinth]\nmod-id = %s\nversion = %s\n", q(v.ProjectID), q(v.ID))
		files[i] = file{rel: name, data: b.Bytes(), meta: true}
		found++
	}
	fmt.Printf("%d encontrados no Modrinth (baixados de lá); %d vão direto do repositório.\n", found, len(hashes)-found)
	// arquivos que não estão no Modrinth mas são "somente cliente"/"somente servidor" ficam
	// como arquivos normais; o side é aplicado no index
	return files, nil
}

func sideOf(client, server string) string {
	switch {
	// mods marcados como "só servidor" no Modrinth vão para os dois lados: essa marcação
	// costuma estar errada (ex.: Lithostitched é exigido pelo Terralith no cliente)
	// e um mod a mais no cliente não quebra o jogo.
	case server == "unsupported" && client != "unsupported":
		return "client"
	default:
		return "both"
	}
}

// q formata uma string TOML básica (as escapes do JSON são válidas em TOML)
func q(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

func sha256hex(b []byte) string {
	h := sha256.Sum256(b)
	return hex.EncodeToString(h[:])
}

func buildPack(cfg Config, inst instance, files []file, version string) map[string][]byte {
	sort.Slice(files, func(i, j int) bool { return files[i].rel < files[j].rel })
	var idx bytes.Buffer
	idx.WriteString("hash-format = \"sha256\"\n")
	out := map[string][]byte{}
	for _, f := range files {
		fmt.Fprintf(&idx, "\n[[files]]\nfile = %s\nhash = %s\n", q(f.rel), q(sha256hex(f.data)))
		if f.meta {
			idx.WriteString("metafile = true\n")
		}
		out[f.rel] = f.data
	}
	out["index.toml"] = idx.Bytes()

	var pack bytes.Buffer
	fmt.Fprintf(&pack, "name = %s\nversion = %s\npack-format = \"packwiz:1.1.0\"\n\n", q(cfg.Nome), q(version))
	fmt.Fprintf(&pack, "[index]\nfile = \"index.toml\"\nhash-format = \"sha256\"\nhash = %s\n\n", q(sha256hex(idx.Bytes())))
	fmt.Fprintf(&pack, "[versions]\nminecraft = %s\nneoforge = %s\n", q(inst.mc), q(inst.neoforge))
	out["pack.toml"] = pack.Bytes()

	info, _ := json.MarshalIndent(map[string]any{
		"nome":      cfg.Nome,
		"versao":    version,
		"minecraft": inst.mc,
		"neoforge":  inst.neoforge,
		"servidor":  cfg.Servidor,
	}, "", "  ")
	out["omnicraft.json"] = info
	return out
}

func writeLocal(dir string, files map[string][]byte) error {
	if err := os.RemoveAll(dir); err != nil {
		return err
	}
	for rel, data := range files {
		p := filepath.Join(dir, filepath.FromSlash(rel))
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			return err
		}
		if err := os.WriteFile(p, data, 0o644); err != nil {
			return err
		}
	}
	return nil
}
