package server

import (
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"net/http"
	"os"
	"path/filepath"
	"strconv"

	"github.com/facet-framework/core/rag"
)

// RAGPath is where the reader searches the index directly.
const RAGPath = "/api/rag"

// The reader's own route into retrieval, without an agent in between.

// RAGResult is one retrieved chunk as the reader draws it.
type RAGResult struct {
	// Feature is the id, so the reader can link a hit into the record.
	Feature  string  `json:"feature,omitempty"`
	Registry string  `json:"registry,omitempty"`
	Kind     string  `json:"kind"`
	Facet    string  `json:"facet"`
	Path     string  `json:"path"`
	Title    string  `json:"title,omitempty"`
	Score    float32 `json:"score"`
	Text     string  `json:"text"`
}

// RAGResponse is what /api/rag answers with.
type RAGResponse struct {
	Available  bool        `json:"available"`
	Reason     string      `json:"reason,omitempty"`
	ReasonCode string      `json:"reasonCode,omitempty"`
	Hint       string      `json:"hint,omitempty"`
	HintCode   string      `json:"hintCode,omitempty"`
	Model      string      `json:"model,omitempty"`
	Chunks     int         `json:"chunks,omitempty"`
	Lexical    bool        `json:"lexical,omitempty"`
	Hits       []RAGResult `json:"hits"`
}

// ragRebuildHint is the English source of the hint code "rag.rebuild-index".
const ragRebuildHint = "Rebuild with `facet rag index`."

func (s *Server) searchIndex(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")

	encode := func(body RAGResponse) {
		if body.Hits == nil {
			body.Hits = []RAGResult{}
		}
		_ = json.NewEncoder(w).Encode(body)
	}

	question := r.URL.Query().Get("q")
	if question == "" {
		encode(RAGResponse{Reason: "no question", ReasonCode: "rag.no-question"})
		return
	}
	limit := 6
	if v, err := strconv.Atoi(r.URL.Query().Get("n")); err == nil && v > 0 && v <= 20 {
		limit = v
	}

	cfg, err := s.selectedConfig()
	if err != nil {
		encode(RAGResponse{Reason: err.Error()})
		return
	}
	path, err := cfg.IndexPath(s.Registry)
	if err != nil {
		encode(RAGResponse{Reason: err.Error()})
		return
	}

	store, err := s.loadSearchStore(path)
	switch {
	case os.IsNotExist(err):
		encode(RAGResponse{
			Reason:     "This project has no search index yet.",
			ReasonCode: "rag.no-index",
			Hint:       "In a terminal: `facet rag index`. Atlas then also answers questions from the wording of the records.",
			HintCode:   "rag.build-index",
		})
		return
	case err != nil:
		encode(RAGResponse{Reason: err.Error(), Hint: ragRebuildHint, HintCode: "rag.rebuild-index"})
		return
	}

	settings := cfg.EmbeddingSettings()
	if s.global && settings.Provider != "" && settings.Provider != "local" {
		encode(RAGResponse{Reason: "Global workspaces use the local search index."})
		return
	}
	if s.global {
		settings.Provider = "local"
	}
	embedder, err := rag.Resolve(settings)
	if err != nil {
		encode(RAGResponse{Reason: err.Error()})
		return
	}

	hits, err := rag.Query(r.Context(), store, embedder, question, limit)
	if err != nil {
		// Core withholds the key from an endpoint the user has not trusted.
		// The provider then refuses the query, and rebuilding the index would
		// not help; its notice says how to trust the endpoint.
		if notice := rag.Notice(embedder); notice != "" {
			encode(RAGResponse{Reason: err.Error(), Hint: notice})
			return
		}
		encode(RAGResponse{Reason: err.Error(), Hint: ragRebuildHint, HintCode: "rag.rebuild-index"})
		return
	}

	body := RAGResponse{
		Available: true,
		Model:     store.Provider + "/" + store.Model,
		Chunks:    store.Len(),
		// Flagged rather than left for the reader to infer from a model name:
		// a lexical index matches words and not meaning, and an interface that
		// does not say so invites the results to be trusted as if it did.
		Lexical: store.Provider == "local",
		Hits:    make([]RAGResult, 0, len(hits)),
	}
	for _, h := range hits {
		body.Hits = append(body.Hits, RAGResult{
			Feature:  h.Feature,
			Registry: h.Registry,
			Kind:     h.Kind,
			Facet:    h.Facet,
			Path:     h.Path,
			Title:    h.Title,
			Score:    h.Score,
			Text:     h.Text,
		})
	}
	encode(body)
}

func (s *Server) loadSearchStore(path string) (*rag.Store, error) {
	if !s.global {
		return rag.LoadStore(path)
	}
	root := s.globalRoots[s.Registry.Root]
	rel, err := filepath.Rel(s.Registry.Root, path)
	if root == nil || err != nil || !filepath.IsLocal(rel) {
		return nil, fs.ErrPermission
	}
	f, err := openGlobalFile(root, rel)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	const maxIndexBytes = 16 << 20
	if info, err := f.Stat(); err != nil || !info.Mode().IsRegular() {
		return nil, fs.ErrInvalid
	} else if info.Size() > maxIndexBytes {
		return nil, errors.New(workspaceLimitMessage)
	}
	store := new(rag.Store)
	loader, ok := any(store).(interface{ LoadFrom(io.Reader, string) error })
	if !ok {
		return nil, errors.New("global search requires an Atlas build with scoped Core reads")
	}
	return store, loader.LoadFrom(io.LimitReader(f, maxIndexBytes+1), path)
}
