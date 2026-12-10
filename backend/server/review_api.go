package server

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/facet-framework/atlas/backend/internal/review"
)

// Reader routes over the project's staged scenario source changes.
const (
	ReviewAPIPath     = "/api/review"
	ReviewSourcePath  = "/api/review/source"
	ReviewSessionPath = "/api/review/session"
)

var errReviewDisabled = errors.New("review state is not configured for this reader")

// reviewSourceRequest names a scenario and, when staging, its new source.
type reviewSourceRequest struct {
	ID       string `json:"id"`
	Scenario string `json:"scenario"`
	To       string `json:"to,omitempty"`
}

type reviewSessionRequest struct {
	Scope string `json:"scope"`
}

// @facet: workspace/hosting/registry-review
// @facet-role: primary
//
// reviewState answers the staged changes, each marked stale when its record
// changed since, and the review session. The reader polls it; an unchanged
// state answers 304 against the ETag it sent last.
func (s *Server) reviewState(w http.ResponseWriter, r *http.Request) {
	if s.ReviewStore == nil {
		writeReviewError(w, errReviewDisabled)
		return
	}
	view, err := s.ReviewStore.View()
	if err != nil {
		writeReviewError(w, err)
		return
	}
	body, err := json.Marshal(view)
	if err != nil {
		writeReviewError(w, err)
		return
	}
	sum := sha256.Sum256(body)
	etag := `"` + hex.EncodeToString(sum[:16]) + `"`
	w.Header().Set("ETag", etag)
	w.Header().Set("Cache-Control", "no-store")
	if r.Header.Get("If-None-Match") == etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(append(body, '\n'))
}

// @facet: workspace/hosting/registry-review
// @facet-role: primary
//
// reviewSource stages (POST) or drops (DELETE) one scenario's source change.
// The reader may confirm a scenario as the owner's; the store refuses that
// beside a deviation.
func (s *Server) reviewSource(w http.ResponseWriter, r *http.Request) {
	var input reviewSourceRequest
	if !s.reviewWrite(w, r, &input) {
		return
	}
	var view review.View
	var err error
	if r.Method == http.MethodDelete {
		view, err = s.ReviewStore.Unstage(input.ID, input.Scenario, review.ByReader)
	} else {
		view, err = s.stageReview(input, review.ByReader)
	}
	if err != nil {
		writeReviewError(w, err)
		return
	}
	writeJSON(w, view)
}

// reviewSession starts (POST) or ends (DELETE) the review session.
func (s *Server) reviewSession(w http.ResponseWriter, r *http.Request) {
	var input reviewSessionRequest
	if !s.reviewWrite(w, r, &input) {
		return
	}
	var view review.View
	var err error
	if r.Method == http.MethodDelete {
		view, err = s.ReviewStore.EndSession()
	} else if err = s.validReviewScope(input.Scope); err == nil {
		view, err = s.ReviewStore.StartSession(input.Scope)
	}
	if err != nil {
		writeReviewError(w, err)
		return
	}
	writeJSON(w, view)
}

// reviewWrite checks a write request and decodes its body. A DELETE without
// a body is a request with empty fields.
func (s *Server) reviewWrite(w http.ResponseWriter, r *http.Request, input any) bool {
	if !sameServerOrigin(r) {
		w.Header().Set("Cache-Control", "no-store")
		http.Error(w, "only this server's reader may change the review", http.StatusForbidden)
		return false
	}
	if s.ReviewStore == nil {
		writeReviewError(w, errReviewDisabled)
		return false
	}
	body := http.MaxBytesReader(w, r.Body, 8192)
	decoder := json.NewDecoder(body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(input); err != nil && !(r.Method == http.MethodDelete && errors.Is(err, io.EOF)) {
		writeReviewError(w, fmt.Errorf("%w: request body: %v", review.ErrInvalid, err))
		return false
	}
	return true
}

// stageReview resolves a record ID to its file and stages the change.
func (s *Server) stageReview(input reviewSourceRequest, by string) (review.View, error) {
	if input.ID == "" || input.Scenario == "" {
		return review.View{}, fmt.Errorf("%w: id and scenario are required", review.ErrInvalid)
	}
	catalogue, err := s.reviewCatalogue()
	if err != nil {
		return review.View{}, err
	}
	record, ok := catalogue.records[input.ID]
	if !ok {
		return review.View{}, fmt.Errorf("%w: unknown record %q", review.ErrNotFound, input.ID)
	}
	rel, err := filepath.Rel(s.ReviewStore.Root(), record.file)
	rel = filepath.ToSlash(rel)
	if err != nil || rel == ".." || strings.HasPrefix(rel, "../") {
		return review.View{}, fmt.Errorf("%w: record %q lies outside the project root %s", review.ErrRefused, input.ID, s.ReviewStore.Root())
	}
	return s.ReviewStore.Stage(review.Change{ID: input.ID, Path: rel, Scenario: input.Scenario, To: input.To, By: by})
}

var reviewScopePattern = regexp.MustCompile(`^[a-z][a-z0-9-]*(/[a-z][a-z0-9-]*){0,2}$`)

// validReviewScope accepts no scope, or a domain, capability or feature ID
// that at least one record falls under.
func (s *Server) validReviewScope(scope string) error {
	if scope == "" {
		return nil
	}
	if !reviewScopePattern.MatchString(scope) {
		return fmt.Errorf("%w: scope %q is not a domain, capability or feature ID", review.ErrInvalid, scope)
	}
	catalogue, err := s.reviewCatalogue()
	if err != nil {
		return err
	}
	for id := range catalogue.records {
		if id == scope || strings.HasPrefix(id, scope+"/") {
			return nil
		}
	}
	return fmt.Errorf("%w: no record lies under scope %q", review.ErrNotFound, scope)
}

// writeReviewError answers an error as JSON with the status its kind implies.
func writeReviewError(w http.ResponseWriter, err error) {
	status := http.StatusInternalServerError
	switch {
	case errors.Is(err, errReviewDisabled), errors.Is(err, review.ErrNotFound):
		status = http.StatusNotFound
	case errors.Is(err, review.ErrInvalid):
		status = http.StatusBadRequest
	case errors.Is(err, review.ErrRefused):
		status = http.StatusConflict
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
}
