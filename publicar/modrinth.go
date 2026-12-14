package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"time"
)

const userAgent = "omnicraft-publicar/1.0"

var httpClient = &http.Client{Timeout: 60 * time.Second}

type mrFile struct {
	URL      string            `json:"url"`
	Filename string            `json:"filename"`
	Hashes   map[string]string `json:"hashes"`
}

type mrVersion struct {
	ID        string   `json:"id"`
	ProjectID string   `json:"project_id"`
	Files     []mrFile `json:"files"`
}

type mrProject struct {
	ID         string `json:"id"`
	Slug       string `json:"slug"`
	Title      string `json:"title"`
	ClientSide string `json:"client_side"`
	ServerSide string `json:"server_side"`
}

func mrDo(req *http.Request, out any) error {
	req.Header.Set("User-Agent", userAgent)
	var resp *http.Response
	var err error
	for try := 0; try < 3; try++ {
		resp, err = httpClient.Do(req)
		if err == nil && resp.StatusCode != 429 && resp.StatusCode < 500 {
			break
		}
		if resp != nil {
			resp.Body.Close()
		}
		time.Sleep(time.Duration(try+1) * 2 * time.Second)
		if req.GetBody != nil {
			req.Body, _ = req.GetBody()
		}
	}
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	if resp.StatusCode != 200 {
		return fmt.Errorf("Modrinth respondeu %d: %s", resp.StatusCode, body)
	}
	return json.Unmarshal(body, out)
}

func modrinthVersionFiles(hashes []string) (map[string]mrVersion, error) {
	out := map[string]mrVersion{}
	for start := 0; start < len(hashes); start += 500 {
		end := min(start+500, len(hashes))
		body, _ := json.Marshal(map[string]any{"hashes": hashes[start:end], "algorithm": "sha1"})
		req, _ := http.NewRequest("POST", mrBase()+"/version_files", bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		part := map[string]mrVersion{}
		if err := mrDo(req, &part); err != nil {
			return nil, err
		}
		for k, v := range part {
			out[k] = v
		}
	}
	return out, nil
}

func modrinthProjects(ids []string) (map[string]mrProject, error) {
	out := map[string]mrProject{}
	for start := 0; start < len(ids); start += 100 {
		end := min(start+100, len(ids))
		idj, _ := json.Marshal(ids[start:end])
		req, _ := http.NewRequest("GET", mrBase()+"/projects?ids="+url.QueryEscape(string(idj)), nil)
		var list []mrProject
		if err := mrDo(req, &list); err != nil {
			return nil, err
		}
		for _, p := range list {
			out[p.ID] = p
		}
	}
	return out, nil
}

func mrBase() string {
	if b := os.Getenv("OMNICRAFT_MODRINTH_API"); b != "" {
		return b
	}
	return "https://api.modrinth.com/v2"
}
