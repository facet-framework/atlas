package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/facet-framework/atlas/backend/internal/readerfiles"
)

func smoke(dir, platform string) error {
	info, entry, err := readArtifact(dir)
	if err != nil {
		return err
	}
	if entry.Platform != platform {
		return errors.New("archive does not match requested platform")
	}
	root, err := os.MkdirTemp("", "facet-atlas-smoke-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(root)
	if err := extract(filepath.Join(dir, entry.Archive), root); err != nil {
		return err
	}
	suffix := ""
	if strings.HasPrefix(platform, "windows_") {
		suffix = ".exe"
	}
	bin := filepath.Join(root, "facet"+suffix)
	if err := verify(bin, entry.BinarySHA256); err != nil {
		return err
	}
	bins, err := sidecars()
	if err != nil {
		return err
	}
	if len(entry.SidecarSHA256) != len(bins) {
		return errors.New("bundled sidecar inventory differs")
	}
	for _, sidecar := range bins {
		if err := verify(filepath.Join(root, sidecar.name+suffix), entry.SidecarSHA256[sidecar.name]); err != nil {
			return err
		}
	}
	raw, err := output(nil, bin, "version", "--json")
	if err != nil {
		return err
	}
	var identity struct {
		AtlasVersion string `json:"atlas_version"`
		UIVersion    string `json:"ui_version"`
		Version      string
		SourceCommit string `json:"source_commit"`
		Dirty        *bool
	}
	if err := json.Unmarshal([]byte(raw), &identity); err != nil {
		return err
	}
	if identity.AtlasVersion != info.Version || identity.UIVersion != info.UIVersion || identity.Version != strings.TrimPrefix(info.CoreVersion, "v") ||
		identity.SourceCommit != info.SourceCommit || identity.Dirty == nil || *identity.Dirty {
		return errors.New("archive binary identity differs from manifest")
	}
	project := filepath.Join(root, "project")
	fixture := filepath.Join(project, "docs", "facets", "features", "demo", "reader")
	if err := os.MkdirAll(fixture, 0755); err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(fixture, "example.yaml"), []byte("schema_version: \"0.1\"\nid: demo/reader/example\nlifecycle: planned\n"), 0644); err != nil {
		return err
	}
	return smokeServer(bin, project)
}

// smokeTrustedOriginURL is the HTTPS address a reverse proxy would publish the
// reader under; the smoke check sends its Host and Origin as the proxy would.
const smokeTrustedOriginURL = "https://atlas.smoke.test"

var serverURL = regexp.MustCompile(`http://(?:localhost|127\.0\.0\.1):[0-9]+`)

// startSmokeReader starts 'facet ui' over project with extra flags and
// returns the address it announces. stop ends the process.
func startSmokeReader(bin, project string, extra ...string) (address string, stop func(), err error) {
	ctx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
	args := append([]string{"--root", project, "ui", "--no-open", "--port", "0"}, extra...)
	cmd := exec.CommandContext(ctx, bin, args...)
	log := new(bytes.Buffer)
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		cancel()
		return "", nil, err
	}
	cmd.Stderr = log
	if err := cmd.Start(); err != nil {
		cancel()
		return "", nil, err
	}
	stop = func() { cancel(); _ = cmd.Wait() }
	addresses := make(chan string, 1)
	go func() {
		reader := bufio.NewScanner(stdout)
		for reader.Scan() {
			if address := serverURL.FindString(reader.Text()); address != "" {
				addresses <- address
				_, _ = io.Copy(io.Discard, stdout)
				return
			}
		}
		close(addresses)
	}()
	select {
	case address = <-addresses:
		if address == "" {
			stop()
			return "", nil, errors.New("reader exited before announcing a URL")
		}
		return address, stop, nil
	case <-ctx.Done():
		stop()
		return "", nil, ctx.Err()
	}
}

func smokeServer(bin, project string) error {
	address, stop, err := startSmokeReader(bin, project)
	if err != nil {
		return err
	}
	defer stop()
	jar, err := cookiejar.New(nil)
	if err != nil {
		return err
	}
	client := http.Client{Timeout: 20 * time.Second, Jar: jar}
	get := func(endpoint string) (string, error) {
		request, err := http.NewRequest(http.MethodGet, address+endpoint, nil)
		if err != nil {
			return "", err
		}
		request.Header.Set("Origin", address)
		resp, err := client.Do(request)
		if err != nil {
			return "", err
		}
		defer resp.Body.Close()
		if resp.StatusCode != 200 {
			return "", fmt.Errorf("GET %s: %s", endpoint, resp.Status)
		}
		body, err := io.ReadAll(resp.Body)
		return string(body), err
	}
	html, err := get("/")
	if err != nil {
		return err
	}
	if !strings.Contains(html, "<html") {
		return errors.New("start page is not HTML")
	}
	fmt.Println("GET /: 200, HTML")
	started := time.Now()
	files, err := readerfiles.Crawl(func(name string) ([]byte, error) {
		return getSubresource(&client, address, name)
	})
	if err != nil {
		return fmt.Errorf("reader file missing from the archive: %w", err)
	}
	if !slices.ContainsFunc(files, func(name string) bool { return strings.HasSuffix(name, ".js") }) {
		return errors.New("start page loads no script: the embedded reader is missing")
	}
	fmt.Printf("GET every file the start page loads, transitively: %d files, 200, %s\n", len(files), time.Since(started).Round(time.Millisecond))
	repo, err := get("/api/repo/state")
	if err != nil {
		return err
	}
	if !json.Valid([]byte(repo)) {
		return errors.New("invalid repository state")
	}
	fmt.Println("GET /api/repo/state: 200, JSON")
	foreign, err := http.NewRequest(http.MethodGet, address+"/api/repo/state", nil)
	if err != nil {
		return err
	}
	foreign.Header.Set("Origin", "http://127.0.0.1:1")
	foreignResponse, err := client.Do(foreign)
	if err != nil {
		return err
	}
	defer foreignResponse.Body.Close()
	if foreignResponse.StatusCode != http.StatusForbidden {
		return fmt.Errorf("foreign origin GET /api/repo/state: %s", foreignResponse.Status)
	}
	fmt.Println("GET /api/repo/state from foreign localhost origin: 403")
	corpus, err := get("/api/corpus")
	if err != nil {
		return err
	}
	var ready struct{ Records map[string]string }
	for _, event := range strings.Split(corpus, "\n\n") {
		if data, ok := strings.CutPrefix(event, "event: ready\ndata: "); ok {
			if err := json.Unmarshal([]byte(data), &ready); err != nil {
				return err
			}
		}
	}
	if len(ready.Records) != 1 {
		return errors.New("expected one fixture record in corpus")
	}
	for _, record := range ready.Records {
		if !strings.Contains(record, "\nid: demo/reader/example\n") || !strings.Contains(record, "\nlifecycle: planned\n") {
			return errors.New("fixture record differs")
		}
	}
	fmt.Println("GET /api/corpus: 200, ready with demo/reader/example")
	if err := smokePlugins(&client, address); err != nil {
		return err
	}
	return smokeTrustedOrigin(bin, project)
}

// smokeTrustedOrigin starts a second reader that trusts smokeTrustedOriginURL
// and sends Host and Origin as a TLS-terminating proxy would, then probes
// /healthz with a Host no configuration names.
func smokeTrustedOrigin(bin, project string) error {
	address, stop, err := startSmokeReader(bin, project, "--trusted-origin", smokeTrustedOriginURL)
	if err != nil {
		return err
	}
	defer stop()
	client := http.Client{Timeout: 20 * time.Second}
	status := func(endpoint, host, origin string) (int, string, error) {
		request, err := http.NewRequest(http.MethodGet, address+endpoint, nil)
		if err != nil {
			return 0, "", err
		}
		request.Host = host
		if origin != "" {
			request.Header.Set("Origin", origin)
		}
		resp, err := client.Do(request)
		if err != nil {
			return 0, "", err
		}
		defer resp.Body.Close()
		body, err := io.ReadAll(resp.Body)
		return resp.StatusCode, string(body), err
	}
	trustedHost := strings.TrimPrefix(smokeTrustedOriginURL, "https://")
	for _, check := range []struct {
		host, origin string
		want         int
	}{
		{trustedHost, smokeTrustedOriginURL, http.StatusOK},
		{trustedHost, "http://" + trustedHost, http.StatusForbidden},
		{trustedHost, "https://evil.example", http.StatusForbidden},
	} {
		code, _, err := status("/api/repo/state", check.host, check.origin)
		if err != nil {
			return err
		}
		if code != check.want {
			return fmt.Errorf("GET /api/repo/state with Host %s and Origin %s: %d, want %d", check.host, check.origin, code, check.want)
		}
		fmt.Printf("GET /api/repo/state with Host %s and Origin %s: %d\n", check.host, check.origin, code)
	}
	code, body, err := status("/healthz", "probe.internal", "")
	if err != nil {
		return err
	}
	if code != http.StatusOK || body != "ok\n" {
		return fmt.Errorf("GET /healthz with a foreign Host: %d %q", code, body)
	}
	fmt.Println("GET /healthz with a foreign Host: 200, ok")
	return nil
}

func smokePlugins(client *http.Client, address string) error {
	var session struct{ Capabilities map[string]string }
	plugins := []string{"adr", "bpmn", "dmn", "wiki"}
	if err := post(client, address, "/api/plugin/session", "", map[string]any{"plugins": plugins}, &session); err != nil {
		return err
	}
	for _, call := range []struct {
		id, tool string
		args     any
	}{
		{"adr", "repo.list", nil},
		{"bpmn", "bpmn.diagram", map[string]string{"xml": `<definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL"><process id="smoke"><startEvent id="start"/></process></definitions>`}},
		{"dmn", "dmn.inspect", map[string]string{"xml": `<definitions xmlns="https://www.omg.org/spec/DMN/20191111/MODEL/" id="model" name="Smoke" namespace="smoke"><decision id="decision" name="Smoke"/></definitions>`}},
		{"wiki", "confluence.state", nil},
	} {
		var reply struct {
			Result        json.RawMessage
			Error, Denied string
		}
		body := map[string]any{"plugin": call.id, "tool": call.tool, "args": call.args}
		if token := session.Capabilities[call.id]; token != "" {
			if err := post(client, address, "/api/plugin/call", token, body, &reply); err != nil {
				return err
			}
		}
		if len(reply.Result) == 0 || reply.Error != "" || reply.Denied != "" {
			return fmt.Errorf("%s did not return a result: %s %s", call.tool, reply.Error, reply.Denied)
		}
		fmt.Printf("POST /api/plugin/call: 200, %s returned a result\n", call.tool)
	}
	return nil
}

func post(client *http.Client, address, endpoint, token string, body, result any) error {
	data, err := json.Marshal(body)
	if err != nil {
		return err
	}
	request, err := http.NewRequest(http.MethodPost, address+endpoint, bytes.NewReader(data))
	if err != nil {
		return err
	}
	request.Header.Set("Origin", address)
	request.Header.Set("Content-Type", "application/json")
	if token != "" {
		request.Header.Set("X-Facet-Plugin-Capability", token)
	}
	resp, err := client.Do(request)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("POST %s: %s", endpoint, resp.Status)
	}
	return json.NewDecoder(resp.Body).Decode(result)
}

// getSubresource fetches a reader file the way the browser does. For any path
// it has no file for, the server answers a navigation with the index page, so
// a bare GET of a missing chunk returns 200 and HTML. The browser marks a
// script or stylesheet request with Sec-Fetch-Dest, which the server answers
// with 404; the smoke check sends the same header and also requires the
// content type the browser would execute.
func getSubresource(client *http.Client, address, name string) ([]byte, error) {
	endpoint, dest, kind := "/"+name, "", ""
	switch {
	case name == readerfiles.Entry:
		endpoint, dest, kind = "/", "document", "text/html"
	case strings.HasSuffix(name, ".js"), strings.HasSuffix(name, ".mjs"):
		dest, kind = "script", "javascript"
	case strings.HasSuffix(name, ".css"):
		dest, kind = "style", "text/css"
	default:
		dest = "empty"
	}
	request, err := http.NewRequest(http.MethodGet, address+endpoint, nil)
	if err != nil {
		return nil, err
	}
	request.Header.Set("Sec-Fetch-Dest", dest)
	resp, err := client.Do(request)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("GET %s: %s", endpoint, resp.Status)
	}
	if contentType := resp.Header.Get("Content-Type"); kind != "" && !strings.Contains(contentType, kind) {
		return nil, fmt.Errorf("GET %s: Content-Type %q, want %s", endpoint, contentType, kind)
	}
	return io.ReadAll(resp.Body)
}
