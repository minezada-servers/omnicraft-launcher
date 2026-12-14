package main

import (
	"bytes"
	"crypto/sha1"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"sort"
	"strings"
)

type github struct {
	token, repo, branch string
}

type apiError struct {
	status int
	body   string
}

func (e *apiError) Error() string { return fmt.Sprintf("GitHub respondeu %d: %s", e.status, e.body) }

func (g *github) call(method, p string, in, out any) error {
	var body io.Reader
	if in != nil {
		b, _ := json.Marshal(in)
		body = bytes.NewReader(b)
	}
	req, _ := http.NewRequest(method, "https://api.github.com/repos/"+g.repo+p, body)
	req.Header.Set("Authorization", "Bearer "+g.token)
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	req.Header.Set("User-Agent", userAgent)
	resp, err := httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	rb, _ := io.ReadAll(resp.Body)
	if resp.StatusCode >= 300 {
		return &apiError{resp.StatusCode, string(rb)}
	}
	if out != nil {
		return json.Unmarshal(rb, out)
	}
	return nil
}

func gitBlobSHA(data []byte) string {
	h := sha1.New()
	fmt.Fprintf(h, "blob %d\x00", len(data))
	h.Write(data)
	return hex.EncodeToString(h.Sum(nil))
}

type treeEntry struct {
	Path string  `json:"path"`
	Mode string  `json:"mode"`
	Type string  `json:"type"`
	SHA  *string `json:"sha"`
}

// publish substitui o conteúdo de prefix/ no branch pelo pack gerado, num único commit.
func (g *github) publish(prefix string, files map[string][]byte, message string) (int, error) {
	prefix = strings.Trim(prefix, "/")
	var ref struct {
		Object struct{ SHA string } `json:"object"`
	}
	err := g.call("GET", "/git/ref/heads/"+g.branch, nil, &ref)
	if ae, ok := err.(*apiError); ok && (ae.status == 409 || ae.status == 404) {
		// repositório vazio: cria um README para ter o primeiro commit
		fmt.Println("Repositório vazio, criando o primeiro commit...")
		readme := base64.StdEncoding.EncodeToString([]byte("# Modpack OmniCraft\n\nGerado automaticamente pelo omnicraft-publicar. Não edite à mão.\n"))
		if err := g.call("PUT", "/contents/README.md", map[string]string{"message": "Início", "content": readme, "branch": g.branch}, nil); err != nil {
			return 0, err
		}
		err = g.call("GET", "/git/ref/heads/"+g.branch, nil, &ref)
	}
	if err != nil {
		return 0, err
	}
	var commit struct {
		Tree struct{ SHA string } `json:"tree"`
	}
	if err := g.call("GET", "/git/commits/"+ref.Object.SHA, nil, &commit); err != nil {
		return 0, err
	}
	var tree struct {
		Tree []struct {
			Path, Mode, Type, SHA string
		} `json:"tree"`
		Truncated bool `json:"truncated"`
	}
	if err := g.call("GET", "/git/trees/"+commit.Tree.SHA+"?recursive=1", nil, &tree); err != nil {
		return 0, err
	}
	if tree.Truncated {
		return 0, fmt.Errorf("repositório grande demais para listar de uma vez")
	}

	full := func(rel string) string {
		if prefix == "" {
			return rel
		}
		return prefix + "/" + rel
	}
	inPack := func(p string) bool { return prefix == "" || strings.HasPrefix(p, prefix+"/") }

	existing := map[string]string{}
	var entries []treeEntry
	for _, e := range tree.Tree {
		if e.Type != "blob" {
			continue
		}
		existing[e.Path] = e.SHA
		if !inPack(e.Path) || (prefix == "" && e.Path == "README.md") {
			sha := e.SHA
			entries = append(entries, treeEntry{e.Path, e.Mode, "blob", &sha})
		}
	}

	if existing[full("index.toml")] == gitBlobSHA(files["index.toml"]) {
		return 0, nil // nenhum arquivo do pack mudou
	}

	names := make([]string, 0, len(files))
	for rel := range files {
		names = append(names, rel)
	}
	sort.Strings(names)
	changed := 0
	wanted := map[string]bool{}
	for _, rel := range names {
		p := full(rel)
		wanted[p] = true
		data := files[rel]
		sha := gitBlobSHA(data)
		if existing[p] != sha {
			changed++
			fmt.Printf("  enviando %s (%d KB)\n", rel, len(data)/1024)
			var blob struct{ SHA string }
			if err := g.call("POST", "/git/blobs", map[string]string{
				"content": base64.StdEncoding.EncodeToString(data), "encoding": "base64",
			}, &blob); err != nil {
				return 0, err
			}
			sha = blob.SHA
		}
		s := sha
		entries = append(entries, treeEntry{p, "100644", "blob", &s})
	}
	for p := range existing {
		if inPack(p) && !wanted[p] && !(prefix == "" && p == "README.md") {
			fmt.Printf("  removendo %s\n", p)
			changed++
		}
	}
	if changed == 0 {
		return 0, nil
	}

	var newTree struct{ SHA string }
	if err := g.call("POST", "/git/trees", map[string]any{"tree": entries}, &newTree); err != nil {
		return 0, err
	}
	var newCommit struct{ SHA string }
	if err := g.call("POST", "/git/commits", map[string]any{
		"message": message, "tree": newTree.SHA, "parents": []string{ref.Object.SHA},
	}, &newCommit); err != nil {
		return 0, err
	}
	if err := g.call("PATCH", "/git/refs/heads/"+g.branch, map[string]any{"sha": newCommit.SHA}, nil); err != nil {
		return 0, err
	}
	return changed, nil
}
